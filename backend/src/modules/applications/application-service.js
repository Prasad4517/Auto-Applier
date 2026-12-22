'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { createTokenCipher, TokenCipherError } = require('../mailbox/token-cipher');
const { calculateMatch } = require('../discovery/matching-service');
const { resolveStoragePath } = require('../resume/resume-storage');
const { evaluateCandidate } = require('./application-eligibility');
const { buildApplicationSnapshot, buildRawGmailMessage } = require('./message-builder');

function parseScopes(value) {
  if (Array.isArray(value)) return value.filter((scope) => typeof scope === 'string');
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return [];
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function plain(record) {
  return record?.get ? record.get({ plain: true }) : record ? { ...record } : null;
}

function createApplicationService({
  settings,
  googleMailSettings,
  models,
  googleProvider,
  now = () => new Date(),
  readResume = (resume) => fs.readFile(resolveStoragePath(resume.storage_key)),
  transactionRunner,
}) {
  const cipher = createTokenCipher(googleMailSettings);
  const transact = transactionRunner || ((callback) => models.sequelize.transaction(callback));
  const jobCursors = new Map();
  let userCursor = null;

  function enabled() {
    return settings.enabled && googleMailSettings.enabled && googleMailSettings.configured;
  }

  function encrypt(value) {
    try {
      return cipher.encrypt(value);
    } catch {
      throw new AppError(500, 'APPLICATION_SNAPSHOT_STORAGE_FAILED', 'The application message could not be stored securely.');
    }
  }

  function decrypt(row) {
    try {
      return cipher.decrypt({
        key_id: row.snapshot_key_id,
        iv: row.snapshot_iv,
        auth_tag: row.snapshot_auth_tag,
        ciphertext: row.snapshot_ciphertext,
      });
    } catch (error) {
      if (error instanceof TokenCipherError) {
        throw new AppError(409, 'APPLICATION_SNAPSHOT_UNAVAILABLE', 'The stored application message is unavailable. Contact support before retrying.');
      }
      throw error;
    }
  }

  async function hasDuplicateHold(jobId, transaction) {
    return Boolean(await models.JobDuplicateCandidate.findOne({
      where: {
        status: { [Op.in]: ['pending', 'confirmed_same'] },
        [Op.or]: [{ job_a_id: jobId }, { job_b_id: jobId }],
      },
      transaction,
      ...(transaction ? { lock: transaction.LOCK?.UPDATE } : {}),
    }));
  }

  function getMatch(profile, job) {
    return calculateMatch(profile, job, 'job');
  }

  function candidateStatus({ user, profile, job, resume, match }) {
    return evaluateCandidate({ user, profile, job, resume, match, now: now(), settings });
  }

  async function countReserved(userId, since, transaction, excludedOutboxId = null) {
    return models.ApplicationOutbox.count({
      where: {
        user_id: userId,
        ...(excludedOutboxId ? { id: { [Op.ne]: excludedOutboxId } } : {}),
        [Op.or]: [
          { state: 'sent', sent_at: { [Op.gte]: since } },
          { state: { [Op.in]: ['queued', 'sending', 'retry_wait'] }, reserved_at: { [Op.gte]: since } },
          { state: { [Op.in]: ['failed', 'delivery_unknown'] }, updated_at: { [Op.gte]: since } },
        ],
      },
      transaction,
    });
  }

  async function withinCaps(userId, transaction, excludedOutboxId = null) {
    const current = now();
    const dailySince = new Date(current.getTime() - 24 * 60 * 60 * 1000);
    const weeklySince = new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000);
    const daily = await countReserved(userId, dailySince, transaction, excludedOutboxId);
    const weekly = await countReserved(userId, weeklySince, transaction, excludedOutboxId);
    return daily < googleMailSettings.dailySendCap && weekly < googleMailSettings.weeklySendCap;
  }

  async function queueCandidate({ user, profile, job, resume, connection, match, resumeBytes }) {
    const evaluation = candidateStatus({ user, profile, job, resume, match });
    if (!evaluation.eligible || await hasDuplicateHold(job.id)) return false;
    const resumeHash = sha256(resumeBytes);
    return transact(async (transaction) => {
      const currentUser = await models.User.findByPk(user.id, { transaction, lock: transaction.LOCK?.UPDATE });
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: user.id }, transaction, lock: transaction.LOCK?.UPDATE });
      if (!currentUser || !consent || consent.state !== 'active' || consent.policy_version !== googleMailSettings.consentPolicyVersion || consent.selected_resume_id !== resume.id) return false;
      const currentProfile = await models.UserProfile.findOne({ where: { user_id: user.id }, transaction, lock: transaction.LOCK?.UPDATE });
      const currentJob = await models.Job.findByPk(job.id, { transaction, lock: transaction.LOCK?.UPDATE });
      const currentResume = await models.Resume.findOne({ where: { id: resume.id, user_id: user.id }, transaction, lock: transaction.LOCK?.UPDATE });
      const currentConnection = await models.GmailConnection.findOne({ where: { user_id: user.id }, transaction, lock: transaction.LOCK?.UPDATE });
      if (!currentUser || !currentProfile || !currentJob || !currentResume || currentConnection?.state !== 'connected'
        || currentConnection.email !== connection.email || !googleMailSettings.encryptionKeys[currentConnection.token_key_id]
        || !parseScopes(currentConnection.scopes).includes(googleMailSettings.sendScope)) return false;
      try {
        const currentTokens = cipher.decrypt({
          key_id: currentConnection.token_key_id,
          iv: currentConnection.token_iv,
          auth_tag: currentConnection.token_auth_tag,
          ciphertext: currentConnection.token_ciphertext,
        });
        if (!currentTokens.refresh_token) return false;
      } catch {
        return false;
      }
      const currentJobData = plain(currentJob);
      const currentProfileData = plain(currentProfile);
      const currentResumeData = plain(currentResume);
      const currentMatch = getMatch(currentProfileData, currentJobData);
      if (!candidateStatus({ user: plain(currentUser), profile: currentProfileData, job: currentJobData, resume: currentResumeData, match: currentMatch }).eligible) return false;
      if (await hasDuplicateHold(job.id, transaction)) return false;
      if (!(await withinCaps(user.id, transaction))) return false;
      const currentSnapshot = buildApplicationSnapshot({
        user: { id: currentUser.id, connected_email: currentConnection.email },
        profile: currentProfileData,
        job: currentJobData,
        match: currentMatch,
        resume: currentResumeData,
        now: now(),
      });
      const envelope = encrypt(currentSnapshot);

      let application = await models.Application.findOne({ where: { user_id: user.id, job_id: job.id }, transaction, lock: transaction.LOCK?.UPDATE });
      if (application && application.status !== 'draft') return false;
      let latestOutbox = null;
      if (application) {
        latestOutbox = await models.ApplicationOutbox.findOne({
          where: { application_id: application.id },
          order: [['revision', 'DESC']],
          transaction,
          lock: transaction.LOCK?.UPDATE,
        });
        if (latestOutbox && !['cancelled'].includes(latestOutbox.state)) return false;
      }
      const currentTime = now();
      if (!application) {
        application = await models.Application.create({
          user_id: user.id,
          job_id: job.id,
          resume_id: resume.id,
          status: 'draft',
          application_method: 'email',
          external_application_url: null,
          notes: 'Automatically queued under the user’s active Gmail and application consent.',
        }, { transaction });
      } else if (application.resume_id !== resume.id) {
        await application.update({ resume_id: resume.id }, { transaction });
      }
      await models.ApplicationOutbox.create({
        user_id: user.id,
        application_id: application.id,
        resume_id: resume.id,
        revision: (latestOutbox?.revision || 0) + 1,
        state: 'queued',
        snapshot_ciphertext: envelope.ciphertext,
        snapshot_iv: envelope.iv,
        snapshot_auth_tag: envelope.auth_tag,
        snapshot_key_id: envelope.key_id,
        resume_sha256: resumeHash,
        reserved_at: currentTime,
        attempt_count: 0,
        next_attempt_at: currentTime,
      }, { transaction });
      return true;
    });
  }

  async function reconcileUser(userId) {
    const [user, consent, connection, profile] = await Promise.all([
      models.User.findByPk(userId),
      models.AutomaticSendConsent.findOne({ where: { user_id: userId } }),
      models.GmailConnection.findOne({ where: { user_id: userId } }),
      models.UserProfile.findOne({ where: { user_id: userId } }),
    ]);
    if (!enabled() || !user || user.status !== 'active' || !user.email_verified_at || !consent
      || consent.state !== 'active' || consent.policy_version !== googleMailSettings.consentPolicyVersion
      || !consent.selected_resume_id || connection?.state !== 'connected' || !connection.email || !profile
      || !googleMailSettings.encryptionKeys[connection.token_key_id]) return 0;
    const resume = await models.Resume.findOne({
      where: { id: consent.selected_resume_id, user_id: userId, parsing_status: 'completed', malware_scan_status: 'clean' },
    });
    if (!resume || !['pdf', 'docx', 'rtf'].includes(String(resume.file_type).toLowerCase())
      || Number(resume.file_size) > settings.maxAttachmentBytes) return 0;
    const resumeBytes = await readResume(resume).catch(() => null);
    if (!Buffer.isBuffer(resumeBytes) || resumeBytes.length === 0 || resumeBytes.length > settings.maxAttachmentBytes) return 0;

    const jobs = await models.Job.findAll({
      where: {
        job_status: 'active',
        application_method: 'email',
        verification_status: 'verified_from_source',
        risk_status: 'clear',
        hr_email: { [Op.ne]: null },
        last_verified_at: { [Op.gte]: new Date(now().getTime() - settings.freshHours * 60 * 60 * 1000) },
        ...(jobCursors.has(userId) ? { id: { [Op.gt]: jobCursors.get(userId) } } : {}),
      },
      order: [['id', 'ASC']],
      limit: settings.jobsPerUserCycle,
    });
    if (jobs.length === 0 && jobCursors.has(userId)) {
      jobCursors.delete(userId);
      return reconcileUser(userId);
    }
    if (jobs.length > 0) jobCursors.set(userId, plain(jobs[jobs.length - 1]).id);
    let queued = 0;
    for (const record of jobs) {
      const job = plain(record);
      const match = getMatch(plain(profile), job);
      if (!candidateStatus({ user: plain(user), profile: plain(profile), job, resume: plain(resume), match }).eligible) continue;
      if (await queueCandidate({ user: plain(user), profile: plain(profile), job, resume: plain(resume), connection: plain(connection), match, resumeBytes })) queued += 1;
    }
    return queued;
  }

  async function reconcileConsentedUsers() {
    if (!enabled()) return { usersChecked: 0, applicationsQueued: 0 };
    let consents = await models.AutomaticSendConsent.findAll({
      where: {
        state: 'active',
        policy_version: googleMailSettings.consentPolicyVersion,
        ...(userCursor ? { user_id: { [Op.gt]: userCursor } } : {}),
      },
      order: [['user_id', 'ASC']],
      limit: settings.usersPerCycle,
      attributes: ['user_id'],
    });
    if (consents.length === 0 && userCursor) {
      userCursor = null;
      consents = await models.AutomaticSendConsent.findAll({
        where: { state: 'active', policy_version: googleMailSettings.consentPolicyVersion },
        order: [['user_id', 'ASC']],
        limit: settings.usersPerCycle,
        attributes: ['user_id'],
      });
    }
    if (consents.length > 0) userCursor = consents[consents.length - 1].user_id;
    let applicationsQueued = 0;
    for (const consent of consents) {
      try {
        applicationsQueued += await reconcileUser(consent.user_id);
      } catch (error) {
        console.error(`Automatic application reconciliation failed (${error.code || 'RECONCILIATION_FAILED'}); user ${consent.user_id}.`);
      }
    }
    return { usersChecked: consents.length, applicationsQueued };
  }

  async function cancelOutbox(row, code, transaction) {
    await row.update({ state: 'cancelled', last_error_code: code, lease_token: null, lease_expires_at: null }, { transaction });
  }

  async function claimOne() {
    const due = await models.ApplicationOutbox.findAll({
      where: {
        state: { [Op.in]: ['queued', 'retry_wait'] },
        [Op.or]: [{ next_attempt_at: null }, { next_attempt_at: { [Op.lte]: now() } }],
      },
      order: [['reserved_at', 'ASC']],
      limit: 100,
      attributes: ['id', 'user_id'],
    });
    for (const candidate of due) {
      const claimed = await transact(async (transaction) => {
        const user = await models.User.findByPk(candidate.user_id, { transaction, lock: transaction.LOCK?.UPDATE });
        if (!user) return null;
        const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: candidate.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        const outbox = await models.ApplicationOutbox.findOne({ where: { id: candidate.id, user_id: candidate.user_id, state: { [Op.in]: ['queued', 'retry_wait'] } }, transaction, lock: transaction.LOCK?.UPDATE });
        if (!outbox) return null;
        if (!consent || consent.state !== 'active' || consent.policy_version !== googleMailSettings.consentPolicyVersion
          || consent.selected_resume_id !== outbox.resume_id) {
          await cancelOutbox(outbox, 'CONSENT_INACTIVE', transaction);
          return null;
        }
        const inFlight = await models.ApplicationOutbox.count({ where: { user_id: outbox.user_id, state: 'sending' }, transaction });
        if (inFlight > 0) return null;
        const application = await models.Application.findByPk(outbox.application_id, { transaction, lock: transaction.LOCK?.UPDATE });
        const connection = await models.GmailConnection.findOne({ where: { user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        const profile = await models.UserProfile.findOne({ where: { user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        const job = application ? await models.Job.findByPk(application.job_id, { transaction, lock: transaction.LOCK?.UPDATE }) : null;
        const resume = await models.Resume.findOne({ where: { id: outbox.resume_id, user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        if (!enabled() || !user || user.status !== 'active' || !user.email_verified_at || connection?.state !== 'connected'
          || !connection.email || !googleMailSettings.encryptionKeys[connection.token_key_id]
          || !parseScopes(connection.scopes).includes(googleMailSettings.sendScope) || !profile || !job || !resume || !application) {
          await cancelOutbox(outbox, 'SEND_GATE_CLOSED', transaction);
          return null;
        }
        const profileData = plain(profile);
        const jobData = plain(job);
        const resumeData = plain(resume);
        const userData = plain(user);
        const match = getMatch(profileData, jobData);
        const evaluation = candidateStatus({ user: userData, profile: profileData, job: jobData, resume: resumeData, match });
        if (!evaluation.eligible || await hasDuplicateHold(job.id, transaction)) {
          await cancelOutbox(outbox, evaluation.failures[0] || 'JOB_DUPLICATE_REVIEW', transaction);
          return null;
        }
        const snapshot = decrypt(outbox);
        const currentSnapshot = buildApplicationSnapshot({
          user: { id: user.id, connected_email: connection.email },
          profile: profileData,
          job: jobData,
          match,
          resume: resumeData,
          now: now(),
        });
        if (snapshot.jobFactsHash !== currentSnapshot.jobFactsHash || snapshot.profileFactsHash !== currentSnapshot.profileFactsHash
          || snapshot.resumeId !== resume.id || snapshot.from !== connection.email) {
          await cancelOutbox(outbox, 'APPLICATION_FACTS_CHANGED', transaction);
          return null;
        }
        if (!(await withinCaps(outbox.user_id, transaction, outbox.id))) {
          await cancelOutbox(outbox, 'APPLICATION_CAP_REACHED', transaction);
          return null;
        }
        let tokens;
        try {
          tokens = cipher.decrypt({
            key_id: connection.token_key_id,
            iv: connection.token_iv,
            auth_tag: connection.token_auth_tag,
            ciphertext: connection.token_ciphertext,
          });
        } catch {
          await connection.update({ state: 'reauth_required' }, { transaction });
          await cancelOutbox(outbox, 'GMAIL_REAUTH_REQUIRED', transaction);
          return null;
        }
        if (!tokens.refresh_token || !tokens.access_token) {
          await connection.update({ state: 'reauth_required' }, { transaction });
          await cancelOutbox(outbox, 'GMAIL_REAUTH_REQUIRED', transaction);
          return null;
        }
        const leaseToken = crypto.randomBytes(24).toString('base64url');
        const attemptCount = outbox.attempt_count + 1;
        await outbox.update({
          state: 'sending',
          attempt_count: attemptCount,
          lease_token: leaseToken,
          lease_expires_at: new Date(now().getTime() + settings.leaseMs),
          next_attempt_at: null,
          last_error_code: null,
        }, { transaction });
        return {
          outbox: { ...plain(outbox), attempt_count: attemptCount, lease_token: leaseToken },
          connection: plain(connection),
          resume: resumeData,
          tokens,
          snapshot,
        };
      });
      if (claimed) return claimed;
    }
    return null;
  }

  async function markOutbox(id, leaseToken, values) {
    return transact(async (transaction) => {
      const outbox = await models.ApplicationOutbox.findOne({ where: { id, state: 'sending', lease_token: leaseToken }, transaction, lock: transaction.LOCK?.UPDATE });
      if (!outbox) return false;
      await outbox.update({ ...values, lease_token: null, lease_expires_at: null }, { transaction });
      if (values.state === 'sent') {
        const application = await models.Application.findOne({ where: { id: outbox.application_id, user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        if (application && application.status === 'draft') await application.update({ status: 'applied', application_method: 'email', applied_at: values.sent_at }, { transaction });
      }
      return true;
    });
  }

  async function stillAuthorized(claim) {
    return transact(async (transaction) => {
      const user = await models.User.findByPk(claim.outbox.user_id, { transaction, lock: transaction.LOCK?.UPDATE });
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: claim.outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
      const outbox = await models.ApplicationOutbox.findOne({ where: { id: claim.outbox.id, user_id: claim.outbox.user_id, state: 'sending', lease_token: claim.outbox.lease_token }, transaction, lock: transaction.LOCK?.UPDATE });
      const connection = await models.GmailConnection.findOne({ where: { user_id: claim.outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
      const profile = await models.UserProfile.findOne({ where: { user_id: claim.outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
      const resume = await models.Resume.findOne({ where: { id: claim.outbox.resume_id, user_id: claim.outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
      if (!outbox) return false;
      if (!enabled() || consent?.state !== 'active' || consent.policy_version !== googleMailSettings.consentPolicyVersion
        || consent.selected_resume_id !== claim.outbox.resume_id || connection?.state !== 'connected'
        || connection.email !== claim.snapshot.from || !parseScopes(connection.scopes).includes(googleMailSettings.sendScope)
        || user?.status !== 'active' || !user?.email_verified_at || !profile || !resume) {
        await cancelOutbox(outbox, 'SEND_GATE_CLOSED', transaction);
        return false;
      }
      const application = await models.Application.findOne({ where: { id: outbox.application_id, user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
      const job = application ? await models.Job.findByPk(application.job_id, { transaction, lock: transaction.LOCK?.UPDATE }) : null;
      if (!application || !job || await hasDuplicateHold(job.id, transaction)) {
        await cancelOutbox(outbox, 'SEND_GATE_CLOSED', transaction);
        return false;
      }
      const currentMatch = getMatch(plain(profile), plain(job));
      const evaluation = candidateStatus({ user: plain(user), profile: plain(profile), job: plain(job), resume: plain(resume), match: currentMatch });
      const currentSnapshot = buildApplicationSnapshot({
        user: { id: user.id, connected_email: connection.email },
        profile: plain(profile),
        job: plain(job),
        match: currentMatch,
        resume: plain(resume),
        now: now(),
      });
      if (!evaluation.eligible || currentSnapshot.jobFactsHash !== claim.snapshot.jobFactsHash
        || currentSnapshot.profileFactsHash !== claim.snapshot.profileFactsHash) {
        await cancelOutbox(outbox, 'APPLICATION_FACTS_CHANGED', transaction);
        return false;
      }
      return true;
    });
  }

  async function processOne() {
    if (!enabled()) return { state: 'disabled' };
    const claim = await claimOne();
    if (!claim) return { state: 'idle' };
    const { outbox, connection, resume, tokens, snapshot } = claim;
    let resumeBytes;
    let gmailAccepted = false;
    try {
      resumeBytes = await readResume(resume);
      if (!Buffer.isBuffer(resumeBytes) || resumeBytes.length === 0 || resumeBytes.length > settings.maxAttachmentBytes
        || sha256(resumeBytes) !== outbox.resume_sha256) {
        await markOutbox(outbox.id, outbox.lease_token, { state: 'failed', last_error_code: 'RESUME_FILE_CHANGED' });
        return { state: 'failed' };
      }
      if (!(await stillAuthorized(claim))) return { state: 'cancelled' };
      const rawMessage = buildRawGmailMessage(snapshot, resumeBytes);
      const result = await googleProvider.sendRawMessage({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiryDate: connection.token_expires_at ? new Date(connection.token_expires_at).getTime() : 0,
      }, rawMessage);
      gmailAccepted = true;
      const sentAt = now();
      const storedTokens = cipher.encrypt({ access_token: result.accessToken, refresh_token: result.refreshToken });
      let trackingConfirmed = false;
      await transact(async (transaction) => {
        await models.User.findByPk(outbox.user_id, { transaction, lock: transaction.LOCK?.UPDATE });
        const currentOutbox = await models.ApplicationOutbox.findOne({ where: { id: outbox.id, state: 'sending', lease_token: outbox.lease_token }, transaction, lock: transaction.LOCK?.UPDATE });
        if (!currentOutbox) return;
        const currentConnection = await models.GmailConnection.findOne({ where: { user_id: outbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        if (currentConnection?.google_subject === connection.google_subject) {
          await currentConnection.update({
            token_ciphertext: storedTokens.ciphertext,
            token_iv: storedTokens.iv,
            token_auth_tag: storedTokens.auth_tag,
            token_key_id: storedTokens.key_id,
            token_expires_at: new Date(result.expiryDate),
          }, { transaction });
        }
        await currentOutbox.update({
          state: 'sent',
          provider_message_id: result.messageId,
          sent_at: sentAt,
          last_error_code: null,
          lease_token: null,
          lease_expires_at: null,
        }, { transaction });
        const application = await models.Application.findOne({ where: { id: currentOutbox.application_id, user_id: currentOutbox.user_id }, transaction, lock: transaction.LOCK?.UPDATE });
        if (application?.status === 'draft') await application.update({ status: 'applied', application_method: 'email', applied_at: sentAt }, { transaction });
        trackingConfirmed = true;
      });
      if (!trackingConfirmed) {
        console.error(`Gmail accepted the application message but its outbox lease was no longer active; outbox ${outbox.id}.`);
        return { state: 'delivery_unknown' };
      }
      console.info(`Automatic application email accepted by Gmail API; outbox ${outbox.id}.`);
      return { state: 'sent' };
    } catch (error) {
      if (gmailAccepted) {
        await markOutbox(outbox.id, outbox.lease_token, { state: 'delivery_unknown', last_error_code: 'OUTBOX_UPDATE_FAILED_AFTER_GMAIL_ACCEPTED' }).catch(() => {});
        console.error(`Gmail accepted the application message but tracking could not be confirmed; outbox ${outbox.id}.`);
        return { state: 'delivery_unknown' };
      }
      const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(error.code) ? error.code : 'GMAIL_SEND_FAILED';
      if (error?.requiresReconnect) {
        await models.GmailConnection.update({ state: 'reauth_required' }, { where: { user_id: outbox.user_id } }).catch(() => {});
      }
      if (error?.ambiguous) {
        await markOutbox(outbox.id, outbox.lease_token, { state: 'delivery_unknown', last_error_code: 'GMAIL_DELIVERY_UNKNOWN' });
        console.error(`Automatic application email delivery is unknown; outbox ${outbox.id}.`);
        return { state: 'delivery_unknown' };
      }
      if (error?.retryable && outbox.attempt_count < settings.maxAttempts) {
        const exponential = Math.min(6 * 60 * 60 * 1000, 1000 * (2 ** Math.min(outbox.attempt_count, 12)));
        const jitter = Math.floor(exponential * Math.random() * 0.25);
        const delay = Math.min(6 * 60 * 60 * 1000, Math.max(error.retryAfterMs || 0, exponential + jitter));
        await markOutbox(outbox.id, outbox.lease_token, {
          state: 'retry_wait',
          last_error_code: code,
          next_attempt_at: new Date(now().getTime() + delay),
        });
        console.warn(`Automatic application email rate limited; outbox ${outbox.id} will retry later.`);
        return { state: 'retry_wait' };
      }
      await markOutbox(outbox.id, outbox.lease_token, { state: 'failed', last_error_code: code });
      console.error(`Automatic application email failed (${code}); outbox ${outbox.id}.`);
      return { state: 'failed' };
    }
  }

  async function recoverExpiredLeases() {
    const [count] = await models.ApplicationOutbox.update({
      state: 'delivery_unknown',
      last_error_code: 'WORKER_STOPPED_DURING_SEND',
      lease_token: null,
      lease_expires_at: null,
    }, { where: { state: 'sending', lease_expires_at: { [Op.lte]: now() } } });
    return count;
  }

  async function listApplications(userId) {
    const applications = await models.Application.findAll({
      where: { user_id: userId },
      include: [{ model: models.Job, as: 'job' }],
      order: [['created_at', 'DESC']],
      limit: 100,
    });
    if (applications.length === 0) return [];
    const rows = await models.ApplicationOutbox.findAll({
      where: { user_id: userId, application_id: { [Op.in]: applications.map((application) => application.id) } },
      order: [['revision', 'DESC']],
    });
    const latest = new Map();
    for (const row of rows) if (!latest.has(row.application_id)) latest.set(row.application_id, row);
    return applications.map((application) => {
      const outbox = latest.get(application.id);
      let message = null;
      if (outbox) {
        try {
          const snapshot = decrypt(outbox);
          message = { to: snapshot.to, subject: snapshot.subject, attachmentFilename: snapshot.attachmentFilename };
        } catch {
          message = null;
        }
      }
      return {
        ...application.toJSON(),
        delivery: outbox ? {
          state: outbox.state,
          attemptCount: outbox.attempt_count,
          errorCode: outbox.last_error_code,
          providerMessageId: outbox.provider_message_id,
          queuedAt: outbox.reserved_at,
          sentAt: outbox.sent_at,
          nextAttemptAt: outbox.next_attempt_at,
          message,
        } : null,
        draft_subject: null,
        draft_body: null,
      };
    });
  }

  return Object.freeze({ listApplications, processOne, reconcileConsentedUsers, reconcileUser, recoverExpiredLeases });
}

module.exports = { createApplicationService };
