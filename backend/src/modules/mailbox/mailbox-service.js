'use strict';

const crypto = require('node:crypto');
const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { TokenCipherError, createTokenCipher } = require('./token-cipher');
const { GoogleOAuthProviderError } = require('./google-oauth-provider');
const applicationSettings = require('../../config/application-settings');

const AUTHORIZATION_ORIGIN = 'https://accounts.google.com';

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function scopeArray(value) {
  if (Array.isArray(value)) return value.filter((scope) => typeof scope === 'string');
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return [];
}

function createMailboxService({ settings, models, googleProvider, now = () => new Date(), transactionRunner }) {
  const cipher = createTokenCipher(settings);
  const transact = transactionRunner || ((callback) => models.sequelize.transaction(callback));

  function requireConfigured() {
    if (!settings.enabled || !settings.configured) {
      throw new AppError(503, 'GMAIL_OAUTH_NOT_CONFIGURED', 'Gmail authorization is not configured on this server.');
    }
  }

  function encryptEnvelope(value) {
    try {
      return cipher.encrypt(value);
    } catch {
      throw new AppError(500, 'MAILBOX_TOKEN_STORAGE_FAILED', 'Gmail credentials could not be stored securely.');
    }
  }

  function decryptEnvelope(record, prefix = 'token') {
    try {
      return cipher.decrypt({
        key_id: record[`${prefix}_key_id`],
        iv: record[`${prefix}_iv`],
        auth_tag: record[`${prefix}_auth_tag`],
        ciphertext: record[`${prefix}_ciphertext`],
      });
    } catch (error) {
      if (error instanceof TokenCipherError) {
        throw new AppError(409, 'GMAIL_REAUTH_REQUIRED', 'Reconnect Gmail to restore a secure connection.');
      }
      throw error;
    }
  }

  function publicConnection(connection) {
    if (!connection) return null;
    const scopes = scopeArray(connection.scopes);
    const hasTokenEnvelope = Boolean(connection.token_ciphertext && connection.token_iv && connection.token_auth_tag && connection.token_key_id);
    const hasDecryptionKey = Boolean(settings.encryptionKeys[connection.token_key_id]);
    const state = connection.state === 'connected' && hasTokenEnvelope && hasDecryptionKey && scopes.includes(settings.sendScope)
      ? 'connected'
      : connection.state === 'revoked' ? 'disconnected' : 'reauth_required';
    return {
      state,
      email: state === 'connected' ? connection.email : null,
      scopes: state === 'connected' ? scopes : [],
      connectedAt: state === 'connected' ? connection.connected_at : null,
      tokenExpiresAt: state === 'connected' ? connection.token_expires_at : null,
    };
  }

  function publicConsent(consent, connection, availableResumes = []) {
    if (!consent) return null;
    const currentVersion = consent.policy_version === settings.consentPolicyVersion;
    const connected = publicConnection(connection)?.state === 'connected';
    const resumeAvailable = availableResumes.some((resume) => resume.id === consent.selected_resume_id);
    const state = consent.state === 'active' && !currentVersion
      ? 'stale'
      : consent.state === 'active' && (!connected || !resumeAvailable) ? 'blocked' : consent.state;
    return {
      state,
      policyVersion: consent.policy_version,
      selectedResumeId: consent.selected_resume_id || null,
      acceptedAt: consent.accepted_at,
      pausedAt: consent.paused_at,
      withdrawnAt: consent.withdrawn_at,
    };
  }

  async function cancelPendingApplications(userId, code, transaction) {
    if (!models.ApplicationOutbox) return;
    await models.ApplicationOutbox.update({
      state: 'cancelled',
      last_error_code: code,
      lease_token: null,
      lease_expires_at: null,
    }, {
      where: { user_id: userId, state: { [Op.in]: ['queued', 'retry_wait'] } },
      transaction,
    });
  }

  async function getStatus(userId) {
    const [connection, consent, resumes] = await Promise.all([
      models.GmailConnection.findOne({ where: { user_id: userId } }),
      models.AutomaticSendConsent.findOne({ where: { user_id: userId } }),
      models.Resume ? models.Resume.findAll({
        where: { user_id: userId, parsing_status: 'completed', malware_scan_status: 'clean' },
        attributes: ['id', 'original_filename', 'file_type', 'is_primary', 'created_at'],
        order: [['created_at', 'DESC']],
      }) : [],
    ]);
    return {
      configured: Boolean(settings.enabled && settings.configured),
      automaticApplicationsEnabled: applicationSettings.enabled,
      requiredScopes: settings.requiredScopes,
      policyVersion: settings.consentPolicyVersion,
      dailySendCap: settings.dailySendCap,
      weeklySendCap: settings.weeklySendCap,
      availableResumes: resumes.map((resume) => ({
        id: resume.id,
        filename: resume.original_filename,
        fileType: resume.file_type,
        isPrimary: resume.is_primary,
        createdAt: resume.created_at,
      })),
      connection: publicConnection(connection),
      consent: publicConsent(consent, connection, resumes),
    };
  }

  async function startConnection(userId) {
    requireConfigured();
    const state = crypto.randomBytes(32).toString('base64url');
    let authorization;
    try {
      authorization = await googleProvider.createAuthorizationRequest(state);
    } catch {
      throw new AppError(502, 'GMAIL_AUTHORIZATION_UNAVAILABLE', 'Google authorization could not be started. Try again.');
    }
    if (!authorization?.authorizationUrl || typeof authorization.codeVerifier !== 'string' || authorization.codeVerifier.length < 43) {
      throw new AppError(502, 'GMAIL_AUTHORIZATION_UNAVAILABLE', 'Google authorization could not be started. Try again.');
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(authorization.authorizationUrl);
    } catch {
      throw new AppError(502, 'GMAIL_AUTHORIZATION_UNAVAILABLE', 'Google authorization could not be started. Try again.');
    }
    if (parsedUrl.origin !== AUTHORIZATION_ORIGIN
      || parsedUrl.searchParams.get('state') !== state
      || parsedUrl.searchParams.get('client_id') !== settings.clientId
      || parsedUrl.searchParams.get('redirect_uri') !== settings.redirectUri
      || !settings.requiredScopes.every((scope) => scopeArray(parsedUrl.searchParams.get('scope')).includes(scope))) {
      throw new AppError(502, 'GMAIL_AUTHORIZATION_UNAVAILABLE', 'Google authorization could not be started. Try again.');
    }

    const verifier = encryptEnvelope(authorization.codeVerifier);
    const currentTime = now();
    await models.GoogleOAuthAttempt.destroy({ where: { expires_at: { [Op.lte]: currentTime } } });
    await models.GoogleOAuthAttempt.destroy({ where: { user_id: userId } });
    await models.GoogleOAuthAttempt.create({
      user_id: userId,
      state_hash: sha256(state),
      verifier_ciphertext: verifier.ciphertext,
      verifier_iv: verifier.iv,
      verifier_auth_tag: verifier.auth_tag,
      verifier_key_id: verifier.key_id,
      expires_at: new Date(currentTime.getTime() + settings.oauthAttemptLifetimeMs),
    });
    return { authorizationUrl: authorization.authorizationUrl };
  }

  async function consumeAttempt(state) {
    if (typeof state !== 'string' || state.length < 32 || state.length > 256) return null;
    const stateHash = sha256(state);
    return transact(async (transaction) => {
      const attempt = await models.GoogleOAuthAttempt.findOne({
        where: { state_hash: stateHash },
        transaction,
        lock: transaction.LOCK?.UPDATE,
      });
      if (!attempt) return null;
      const value = attempt.get ? attempt.get({ plain: true }) : { ...attempt };
      await attempt.destroy({ transaction });
      return { ...value, expired: new Date(value.expires_at).getTime() <= now().getTime() };
    });
  }

  async function persistConnection(userId, credentials) {
    const currentTime = now();
    return transact(async (transaction) => {
      const user = await models.User.findByPk(userId, { transaction, lock: transaction.LOCK?.UPDATE });
      if (!user) return 'invalid_user';
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      const connection = await models.GmailConnection.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      let refreshToken = credentials.refreshToken;
      if (!refreshToken && connection?.google_subject === credentials.googleSubject && connection.state === 'connected') {
        const previousTokens = decryptEnvelope(connection);
        refreshToken = previousTokens.refresh_token || null;
      }
      if (!refreshToken) return 'refresh_token_missing';

      const encrypted = encryptEnvelope({
        access_token: credentials.accessToken,
        refresh_token: refreshToken,
      });
      const nextValues = {
        google_subject: credentials.googleSubject,
        email: credentials.email,
        scopes: credentials.scopes,
        token_ciphertext: encrypted.ciphertext,
        token_iv: encrypted.iv,
        token_auth_tag: encrypted.auth_tag,
        token_key_id: encrypted.key_id,
        token_expires_at: new Date(credentials.expiryDate),
        state: 'connected',
        connected_at: currentTime,
        revoked_at: null,
      };
      const accountChanged = Boolean(connection?.google_subject && connection.google_subject !== credentials.googleSubject);
      if (connection) await connection.update(nextValues, { transaction });
      else await models.GmailConnection.create({ user_id: userId, ...nextValues }, { transaction });

      if (accountChanged) {
        if (consent && consent.state !== 'withdrawn') {
          await consent.update({ state: 'withdrawn', withdrawn_at: currentTime }, { transaction });
        }
        await cancelPendingApplications(userId, 'GMAIL_ACCOUNT_CHANGED', transaction);
      }
      return 'connected';
    });
  }

  async function completeConnection({ state, code, providerError }) {
    if (!settings.enabled || !settings.configured) return 'unavailable';
    let attempt;
    try {
      attempt = await consumeAttempt(state);
    } catch {
      return 'error';
    }
    if (!attempt) return 'invalid_state';
    if (attempt.expired) return 'expired';
    if (providerError) return providerError === 'access_denied' ? 'denied' : 'error';
    if (typeof code !== 'string' || code.length < 1 || code.length > 4096) return 'error';

    let codeVerifier;
    try {
      codeVerifier = decryptEnvelope(attempt, 'verifier');
    } catch {
      return 'error';
    }
    if (typeof codeVerifier !== 'string') return 'error';

    let credentials;
    try {
      credentials = await googleProvider.exchangeCode(code, codeVerifier);
    } catch (error) {
      return error instanceof GoogleOAuthProviderError && error.code === 'GOOGLE_SCOPE_INSUFFICIENT' ? 'insufficient_scope' : 'error';
    }
    if (!credentials || typeof credentials.googleSubject !== 'string' || typeof credentials.email !== 'string'
      || !credentials.email || !credentials.accessToken || !Number.isFinite(credentials.expiryDate)
      || !scopeArray(credentials.scopes).includes(settings.sendScope)) return 'error';

    try {
      return await persistConnection(attempt.user_id, credentials);
    } catch {
      return 'error';
    }
  }

  async function saveConsent(userId, policyVersion, resumeId) {
    requireConfigured();
    if (policyVersion !== settings.consentPolicyVersion) {
      throw new AppError(409, 'CONSENT_POLICY_CHANGED', 'The automatic-send policy changed. Review the current terms and try again.');
    }
    if (typeof resumeId !== 'string' || !resumeId) {
      throw new AppError(400, 'APPLICATION_RESUME_REQUIRED', 'Choose a completed, security-scanned resume for automatic applications.');
    }
    const currentTime = now();
    return transact(async (transaction) => {
      const user = await models.User.findByPk(userId, { transaction, lock: transaction.LOCK?.UPDATE });
      if (!user) throw new AppError(401, 'SESSION_INVALID', 'Your session has expired. Sign in again.');
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      const resume = await models.Resume.findOne({
        where: { id: resumeId, user_id: userId, parsing_status: 'completed', malware_scan_status: 'clean' },
        transaction,
        lock: transaction.LOCK?.UPDATE,
      });
      if (!resume) {
        throw new AppError(409, 'APPLICATION_RESUME_NOT_READY', 'Choose a resume you own that is fully parsed and passed its security scan.');
      }
      const connection = await models.GmailConnection.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      if (publicConnection(connection)?.state !== 'connected') {
        throw new AppError(409, 'GMAIL_CONNECTION_REQUIRED', 'Connect a Gmail account before enabling automatic-send consent.');
      }
      const tokens = decryptEnvelope(connection);
      if (!tokens.refresh_token) {
        throw new AppError(409, 'GMAIL_REAUTH_REQUIRED', 'Reconnect Gmail to enable a durable authorization.');
      }
      const values = {
        policy_version: policyVersion,
        selected_resume_id: resume.id,
        state: 'active',
        accepted_at: currentTime,
        paused_at: null,
        withdrawn_at: null,
      };
      if (consent) await consent.update(values, { transaction });
      else await models.AutomaticSendConsent.create({ user_id: userId, ...values }, { transaction });
      return 'active';
    });
  }

  async function updateConsent(userId, action) {
    if (!['pause', 'resume', 'withdraw'].includes(action)) {
      throw new AppError(400, 'INVALID_CONSENT_ACTION', 'Consent action must be pause, resume, or withdraw.');
    }
    return transact(async (transaction) => {
      const user = await models.User.findByPk(userId, { transaction, lock: transaction.LOCK?.UPDATE });
      if (!user) throw new AppError(401, 'SESSION_INVALID', 'Your session has expired. Sign in again.');
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      if (!consent || consent.state === 'withdrawn') {
        throw new AppError(409, 'CONSENT_NOT_ACTIVE', 'There is no active automatic-send consent to update.');
      }
      if (action === 'resume') {
        requireConfigured();
        if (consent.policy_version !== settings.consentPolicyVersion) {
          throw new AppError(409, 'CONSENT_POLICY_CHANGED', 'Review and accept the current automatic-send policy before resuming.');
        }
        const resume = await models.Resume.findOne({
          where: { id: consent.selected_resume_id, user_id: userId, parsing_status: 'completed', malware_scan_status: 'clean' },
          transaction,
          lock: transaction.LOCK?.UPDATE,
        });
        if (!resume) throw new AppError(409, 'APPLICATION_RESUME_NOT_READY', 'Select a completed resume that passed its security scan before resuming automatic applications.');
        const connection = await models.GmailConnection.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
        if (publicConnection(connection)?.state !== 'connected') {
          throw new AppError(409, 'GMAIL_CONNECTION_REQUIRED', 'Reconnect Gmail before resuming automatic-send consent.');
        }
        const tokens = decryptEnvelope(connection);
        if (!tokens.refresh_token) throw new AppError(409, 'GMAIL_REAUTH_REQUIRED', 'Reconnect Gmail before resuming automatic-send consent.');
        await consent.update({ state: 'active', paused_at: null }, { transaction });
        return 'active';
      }
      if (action === 'pause') {
        await consent.update({ state: 'paused', paused_at: now() }, { transaction });
        await cancelPendingApplications(userId, 'CONSENT_PAUSED', transaction);
        return 'paused';
      }
      await consent.update({ state: 'withdrawn', withdrawn_at: now() }, { transaction });
      await cancelPendingApplications(userId, 'CONSENT_WITHDRAWN', transaction);
      return 'withdrawn';
    });
  }

  async function disconnect(userId) {
    let refreshToken = null;
    let remoteRevocationRequired = false;
    let providerRevocationConfirmed = true;
    await transact(async (transaction) => {
      const user = await models.User.findByPk(userId, { transaction, lock: transaction.LOCK?.UPDATE });
      if (!user) return;
      await models.GoogleOAuthAttempt.destroy({ where: { user_id: userId }, transaction });
      const consent = await models.AutomaticSendConsent.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      const connection = await models.GmailConnection.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK?.UPDATE });
      if (connection) {
        if (connection.token_ciphertext) {
          remoteRevocationRequired = true;
          try {
            const tokens = decryptEnvelope(connection);
            refreshToken = tokens.refresh_token || tokens.access_token || null;
          } catch {
            providerRevocationConfirmed = false;
          }
        }
        await connection.update({
          google_subject: null,
          email: null,
          scopes: [],
          token_ciphertext: null,
          token_iv: null,
          token_auth_tag: null,
          token_key_id: null,
          token_expires_at: null,
          state: 'revoked',
          revoked_at: now(),
        }, { transaction });
      }
      if (consent && consent.state !== 'withdrawn') {
        await consent.update({ state: 'withdrawn', withdrawn_at: now() }, { transaction });
      }
      await cancelPendingApplications(userId, 'GMAIL_DISCONNECTED', transaction);
    });

    if (remoteRevocationRequired && (!refreshToken || !settings.configured)) {
      providerRevocationConfirmed = false;
    } else if (remoteRevocationRequired && refreshToken) {
      try {
        await googleProvider.revokeToken(refreshToken);
      } catch {
        providerRevocationConfirmed = false;
      }
    }
    return { disconnected: true, providerRevocationConfirmed };
  }

  return Object.freeze({ completeConnection, disconnect, getStatus, saveConsent, startConnection, updateConsent });
}

module.exports = { createMailboxService };
