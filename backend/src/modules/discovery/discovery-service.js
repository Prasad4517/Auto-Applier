'use strict';

const crypto = require('node:crypto');
const { QueryTypes, Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const emailService = require('../../services/email-service');
const aiSettings = require('../../config/discovery-ai-settings');
const { sendDiscoveryNotification } = emailService;
const { sequelize, User, UserProfile, Resume, Job, JobMatch, WalkinDrive, Notification, NotificationPreference, DiscoveryRun, DiscoveryDailyUsage } = require('../../models');
const { searchWeb, DiscoveryProviderError } = require('./brave-search-service');
const { extractPageContent, ContentExtractionError, isBlockedHost, normalizeSourceUrl } = require('./content-extractor');
const { extractOpportunity, OpportunityExtractionError } = require('./opportunity-extractor');
const { validateExtraction, indiaToday } = require('./opportunity-validator');
const { calculateMatch } = require('./matching-service');
const { buildSearchQueries } = require('./search-query-generator');
const { queryHash } = require('./query-priority-engine');
const { recordPossibleDuplicates } = require('./duplicate-review-service');
const { createDiscoveryRunMetrics } = require('./discovery-run-metrics');
const { DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES, DISCOVERY_TARGET_PROFILE_EMAIL } = require('../../constants/discovery-constants');

const LOCK_NAME = 'auto_applier_discovery_v1';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function sourceHost(sourceUrl) {
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./i, '').toLowerCase().slice(0, 100);
  } catch {
    return 'unknown';
  }
}

function stableFingerprint(parts) {
  return sha256(parts.map((part) => String(part || '').trim().toLowerCase()).join('|'));
}

async function withDiscoveryLock(task) {
  const connection = await sequelize.connectionManager.getConnection({ type: 'WRITE' });
  let locked = false;
  try {
    const result = await sequelize.query('SELECT GET_LOCK(:lockName, 0) AS acquired', {
      replacements: { lockName: LOCK_NAME },
      type: QueryTypes.SELECT,
      connection,
    });
    locked = Number(result[0]?.acquired) === 1;
    if (!locked) throw new AppError(409, 'DISCOVERY_ALREADY_RUNNING', 'A discovery run is already in progress.');
    return await task();
  } finally {
    if (locked) {
      await sequelize.query('SELECT RELEASE_LOCK(:lockName)', {
        replacements: { lockName: LOCK_NAME },
        type: QueryTypes.SELECT,
        connection,
      }).catch(() => {});
    }
    await sequelize.connectionManager.releaseConnection(connection);
  }
}

async function createRun(runType, provider = 'brave') {
  return DiscoveryRun.create({
    provider,
    run_type: runType,
    status: 'running',
    started_at: new Date(),
  });
}

async function reserveApiRequest(run, runMetrics, startsQuery) {
  if (run.api_requests >= settings.maxRequestsPerRun) {
    throw new AppError(429, 'DISCOVERY_RUN_LIMIT_REACHED', 'This discovery run reached its configured request limit.');
  }
  const today = indiaToday();
  const [usage] = await DiscoveryDailyUsage.findOrCreate({
    where: { usage_date: today },
    defaults: { usage_date: today, requests_used: 0, updated_at: new Date() },
  });
  if (usage.requests_used >= settings.dailyRequestLimit) {
    throw new AppError(429, 'DISCOVERY_DAILY_LIMIT_REACHED', 'The daily Brave Search request limit has been reached.');
  }
  await usage.update({ requests_used: usage.requests_used + 1, updated_at: new Date() });
  await run.update({ api_requests: run.api_requests + 1 });
  runMetrics.recordApiRequests();
  if (startsQuery) runMetrics.recordQueryExecuted();
}

function assertDiscoveryConfigured() {
  if (!settings.enabled) {
    throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Set DISCOVERY_ENABLED=true in backend/src/constants/discovery-constants.js and restart the backend.');
  }
  if (!settings.braveSearchApiKey) {
    throw new AppError(503, 'BRAVE_NOT_CONFIGURED', 'Add BRAVE_SEARCH_API_KEY to backend/.env to enable discovery.');
  }
  if (!settings.storageRightsConfirmed) {
    throw new AppError(503, 'BRAVE_STORAGE_RIGHTS_REQUIRED', 'Persistent discovery requires a written Brave agreement that permits storage and the intended processing of Search Results.');
  }
  if (settings.allowedSourceHosts.length === 0) {
    throw new AppError(503, 'DISCOVERY_SOURCES_NOT_APPROVED', 'Add source domains to DISCOVERY_ALLOWED_SOURCE_HOSTS only after confirming permission to process those pages.');
  }
  if (!aiSettings.openAiApiKey) {
    throw new AppError(503, 'OPENAI_NOT_CONFIGURED', 'Add OPENAI_API_KEY to backend/.env to extract verified opportunity details.');
  }
}

function bravePersistenceConfigured() {
  return settings.enabled && Boolean(settings.braveSearchApiKey) && settings.storageRightsConfirmed
    && settings.allowedSourceHosts.length > 0 && Boolean(aiSettings.openAiApiKey);
}

async function loadProfiles(userEmail = null) {
  const normalizedEmail = typeof userEmail === 'string' ? userEmail.trim().toLowerCase() : '';
  return UserProfile.findAll({
    include: [{
      model: User,
      as: 'user',
      required: true,
      where: {
        status: 'active',
        email_verified_at: { [Op.not]: null },
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
      },
      attributes: ['id', 'name', 'email'],
    }],
  });
}

async function loadDiscoveryProfiles() {
  return loadProfiles(DISCOVERY_TARGET_PROFILE_EMAIL);
}

function toJobRecord(opportunity, now) {
  const fingerprint = stableFingerprint(opportunity.fingerprintFields);
  return {
    title: opportunity.title,
    company_name: opportunity.companyName,
    description: opportunity.description,
    responsibilities: opportunity.responsibilities,
    required_skills: opportunity.requiredSkills,
    preferred_skills: opportunity.preferredSkills,
    requirements: {
      education: opportunity.education,
      experience_min_months: opportunity.experienceMinMonths,
      experience_max_months: opportunity.experienceMaxMonths,
    },
    experience_min_months: opportunity.experienceMinMonths,
    experience_max_months: opportunity.experienceMaxMonths,
    experience_min_is_strict: opportunity.experienceMinIsStrict,
    experience_max_is_strict: opportunity.experienceMaxIsStrict,
    employment_type: opportunity.employmentType,
    work_mode: opportunity.workMode,
    salary_text: opportunity.salaryText,
    joining_preference: opportunity.joiningPreference,
    salary_currency: 'INR',
    country: opportunity.country,
    city: opportunity.city,
    state: opportunity.state,
    source_name: opportunity.sourceName,
    source_url: opportunity.sourceUrl,
    source_urls: opportunity.sourceUrls,
    fingerprint,
    application_method: opportunity.applicationMethod || (opportunity.type === 'email_job' ? 'email' : 'website'),
    hr_email: opportunity.hrEmail || null,
    email_application_evidence: opportunity.emailApplicationEvidence || null,
    application_url: opportunity.applicationUrl,
    application_deadline: opportunity.applicationDeadline ? new Date(`${opportunity.applicationDeadline}T00:00:00.000Z`) : null,
    posted_at: opportunity.postedAt,
    posted_at_precision: opportunity.postedAtPrecision || (opportunity.postedAt ? 'day' : 'unknown'),
    first_seen_at: now,
    job_status: opportunity.jobStatus,
    verification_status: opportunity.verificationStatus,
    risk_status: opportunity.riskStatus || 'review_required',
    risk_flags: opportunity.riskFlags || [],
    field_evidence: opportunity.fieldEvidence,
    last_seen_at: now,
    last_verified_at: now,
  };
}

function mergeSourceUrls(existingValue, sourceUrl) {
  const values = parseJsonArray(existingValue).filter((value) => typeof value === 'string');
  return [...new Set([...values, sourceUrl])].slice(0, 50);
}

function mergeFieldEvidence(existingValue, incomingValue) {
  const existing = existingValue && typeof existingValue === 'object' && !Array.isArray(existingValue) ? existingValue : {};
  const incoming = incomingValue && typeof incomingValue === 'object' && !Array.isArray(incomingValue) ? incomingValue : {};
  return { ...existing, ...incoming };
}

function retainExistingDetails(existing, incoming, { preserveSource = true } = {}) {
  const values = { ...incoming };
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) {
      values[key] = existing[key];
    }
  }
  values.source_urls = mergeSourceUrls(existing.source_urls, incoming.source_url);
  values.field_evidence = mergeFieldEvidence(existing.field_evidence, incoming.field_evidence);
  if (preserveSource) {
    values.source_url = existing.source_url || incoming.source_url;
    values.source_name = existing.source_name || incoming.source_name;
  }
  return values;
}

async function saveJob(opportunity) {
  const now = new Date();
  const values = toJobRecord(opportunity, now);
  let job = await Job.findOne({ where: { fingerprint: values.fingerprint } });
  if (!job) job = await Job.findOne({ where: { source_url: values.source_url } });
  if (job) {
    const retainedValues = retainExistingDetails(job, values);
    await job.update({
      ...retainedValues,
      risk_status: values.risk_status,
      risk_flags: values.risk_flags,
      posted_at: job.posted_at || values.posted_at,
      posted_at_precision: job.posted_at_precision && job.posted_at_precision !== 'unknown' ? job.posted_at_precision : values.posted_at_precision,
      first_seen_at: job.first_seen_at || values.first_seen_at,
    });
    const duplicateCandidates = await recordPossibleDuplicates(job);
    return { job, created: false, duplicateCandidates };
  }
  const createdJob = await Job.create(values);
  const duplicateCandidates = await recordPossibleDuplicates(createdJob);
  return { job: createdJob, created: true, duplicateCandidates };
}

function toWalkinRecord(opportunity, now) {
  return {
    company_name: opportunity.companyName,
    job_title: opportunity.title,
    description: opportunity.description,
    required_skills: opportunity.requiredSkills,
    preferred_skills: opportunity.preferredSkills,
    responsibilities: opportunity.responsibilities,
    employment_type: opportunity.employmentType,
    work_mode: opportunity.workMode,
    salary_text: opportunity.salaryText,
    education: opportunity.education,
    passing_years: opportunity.passingYears,
    graduation_years_are_strict: opportunity.graduationYearsAreStrict,
    experience_min_months: opportunity.experienceMinMonths,
    experience_max_months: opportunity.experienceMaxMonths,
    experience_min_is_strict: opportunity.experienceMinIsStrict,
    experience_max_is_strict: opportunity.experienceMaxIsStrict,
    drive_date: opportunity.driveDate,
    reporting_start_time: opportunity.reportingStartTime,
    reporting_end_time: opportunity.reportingEndTime,
    venue_address: opportunity.venueAddress,
    city: opportunity.city,
    state: opportunity.state,
    country: opportunity.country,
    documents_required: opportunity.documentsRequired,
    interview_rounds: opportunity.interviewRounds,
    registration_url: opportunity.registrationUrl,
    registration_deadline: opportunity.registrationDeadline,
    contact_email: opportunity.contactEmail,
    contact_email_evidence: opportunity.contactEmailEvidence,
    source_name: opportunity.sourceName,
    source_url: opportunity.sourceUrl,
    source_urls: opportunity.sourceUrls,
    fingerprint: stableFingerprint(opportunity.fingerprintFields),
    field_evidence: opportunity.fieldEvidence,
    verification_status: opportunity.verificationStatus,
    drive_status: opportunity.driveStatus,
    posted_at: opportunity.postedAt,
    last_seen_at: now,
    last_verified_at: opportunity.verificationStatus === 'verified_from_source' ? now : null,
  };
}

async function saveWalkin(opportunity) {
  const now = new Date();
  const values = toWalkinRecord(opportunity, now);
  let drive = await WalkinDrive.findOne({ where: { fingerprint: values.fingerprint } });
  if (!drive) drive = await WalkinDrive.findOne({ where: { source_url: values.source_url } });
  if (drive) {
    await drive.update({
      ...retainExistingDetails(drive, values),
    });
    return { drive, created: false };
  }
  return { drive: await WalkinDrive.create(values), created: true };
}

async function createMatchNotification(user, opportunityType, opportunity, match) {
  if (match.eligibility_status === 'ineligible') return false;
  if (match.match_score === null || match.match_score < 35) return false;
  const type = opportunityType === 'walkin' ? 'walkin_drive' : 'job_match';
  const referenceId = opportunity.id;
  const dedupeKey = sha256(`${user.id}|${type}|${referenceId}`);
  const preference = await NotificationPreference.findOrCreate({
    where: { user_id: user.id },
    defaults: { user_id: user.id },
  }).then(([record]) => record);
  const categoryEnabled = opportunityType === 'walkin' ? preference.walkin_alerts : preference.new_job_alerts;
  const createInApp = preference.in_app_enabled && categoryEnabled;
  const sendEmail = settings.emailNotificationsEnabled && preference.email_enabled && categoryEnabled;
  if (!createInApp && !sendEmail) return false;

  const titleText = opportunityType === 'walkin'
    ? `Walk-in drive: ${opportunity.job_title}`
    : `Job match: ${opportunity.title}`;
  const location = [opportunity.city, opportunity.state, opportunity.country].filter(Boolean).join(', ') || 'Location not listed';
  const message = opportunityType === 'walkin'
    ? `${opportunity.company_name} · ${location}. ${opportunity.drive_date ? `Drive date: ${opportunity.drive_date}.` : 'The drive date is unverified.'} ${match.explanation}`
    : `${opportunity.company_name} · ${location}. Apply by email to ${opportunity.hr_email}. Match score: ${match.match_score ?? 'unknown'}%.`;
  const [notification, created] = await Notification.findOrCreate({
    where: { dedupe_key: dedupeKey },
    defaults: {
      user_id: user.id,
      type,
      title: titleText.slice(0, 255),
      message: message.slice(0, 4000),
      reference_type: opportunityType,
      reference_id: referenceId,
      dedupe_key: dedupeKey,
      email_status: sendEmail ? 'pending' : 'not_requested',
    },
  });
  if (sendEmail && (created || notification.email_status === 'failed' || notification.email_status === 'pending')) {
    try {
      await notification.update({ email_status: 'pending', email_error_code: null });
      await sendDiscoveryNotification(user, notification, opportunity);
      await notification.update({ email_status: 'sent', email_sent_at: new Date(), email_error_code: null });
    } catch {
      await notification.update({ email_status: 'failed', email_error_code: 'EMAIL_DELIVERY_FAILED' });
    }
  }
  return created && notification.id;
}

async function persistMatches(profiles, opportunity, opportunityType) {
  const evaluations = [];
  for (const profile of profiles) {
    const user = profile.user;
    const match = calculateMatch(profile, opportunity, opportunityType);
    if (match.match_score !== null && user?.id) {
      evaluations.push({
        profileKey: user.id,
        relevant: match.eligibility_status !== 'ineligible' && match.match_score >= 35,
      });
    }
    if (opportunityType === 'job') {
      const resume = await Resume.findOne({ where: { user_id: user.id, is_primary: true }, attributes: ['id'] });
      if (resume) {
        const where = { user_id: user.id, job_id: opportunity.id, resume_id: resume.id };
        const qualifiesForMatchRecord = match.eligibility_status !== 'ineligible'
          && match.match_score !== null
          && match.match_score >= 35;
        if (!qualifiesForMatchRecord) {
          await JobMatch.destroy({ where });
        } else {
          const values = {
            user_id: user.id,
            job_id: opportunity.id,
            resume_id: resume.id,
            match_score: match.match_score,
            eligibility_status: match.eligibility_status,
            matched_skills: match.matched_skills,
            missing_skills: match.missing_skills,
            explanation: match.explanation,
          };
          const [record] = await JobMatch.findOrCreate({ where, defaults: values });
          await record.update(values);
        }
      }
    }
    if (match.eligibility_status === 'ineligible' || match.match_score === null || match.match_score < 35) continue;
    await createMatchNotification(user, opportunityType, opportunity, match);
  }
  return {
    evaluatedMatches: evaluations.length,
    relevantMatches: evaluations.filter((item) => item.relevant).length,
    evaluations,
  };
}

async function processOpportunity(result, profiles, run, runMetrics) {
  let page;
  runMetrics.recordApiRequests();
  runMetrics.recordExtractionAttempt(result.queryMetadata);
  try {
    page = await extractPageContent(result.url);
  } catch (error) {
    if (error instanceof ContentExtractionError) {
      if (DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES.includes(error.code)) {
        runMetrics.recordProviderFailure();
        runMetrics.recordFailedRequest();
        runMetrics.recordQueryProviderFailure(result.queryMetadata);
      } else runMetrics.recordRejectedResult(1, result.queryMetadata);
      console.warn('[discovery][brave] Source page rejected.', {
        runId: run.id,
        sourceHost: sourceHost(result.url),
        code: error.code,
      });
      return null;
    }
    runMetrics.recordRejectedResult(1, result.queryMetadata);
    console.warn('[discovery][brave] Source page could not be processed.', {
      runId: run.id,
      sourceHost: sourceHost(result.url),
      code: typeof error?.code === 'string' ? error.code : 'SOURCE_FETCH_FAILED',
    });
    return null;
  }
  runMetrics.recordApiRequests();
  const extracted = await extractOpportunity(page);
  const opportunity = validateExtraction(extracted, page.text, page.canonicalUrl, sourceHost(page.canonicalUrl));
  if (!opportunity) {
    runMetrics.recordRejectedResult(1, result.queryMetadata);
    return null;
  }

  if (opportunity.type === 'email_job' || opportunity.type === 'job_posting') {
    const { job, created, duplicateCandidates } = await saveJob(opportunity);
    const matchSummary = await persistMatches(profiles, job, 'job');
    if (created) await run.increment('jobs_saved', { by: 1 });
    runMetrics.recordExtractionSuccess(result.queryMetadata);
    runMetrics.recordOpportunity({
      id: job.id,
      created,
      verificationStatus: job.verification_status,
      postedAt: job.posted_at,
      postedAtPrecision: job.posted_at_precision,
      applicationMethod: job.application_method,
      hrEmail: job.hr_email,
      applicationUrl: job.application_url,
      duplicateCandidates,
      evaluatedMatches: matchSummary.evaluations,
    });
    runMetrics.recordQueryOpportunity(result.queryMetadata, {
      id: job.id,
      verificationStatus: job.verification_status,
      postedAt: job.posted_at,
      postedAtPrecision: job.posted_at_precision,
      applicationMethod: job.application_method,
      hrEmail: job.hr_email,
      duplicateCandidates,
      evaluatedMatches: matchSummary.evaluations,
    });
    return 'job';
  }
  const { drive, created } = await saveWalkin(opportunity);
  const matchSummary = await persistMatches(profiles, drive, 'walkin');
  if (created) await run.increment('drives_saved', { by: 1 });
  runMetrics.recordExtractionSuccess(result.queryMetadata);
  runMetrics.recordOpportunity({
    id: drive.id,
    kind: 'walkin',
    created,
    verificationStatus: drive.verification_status,
    postedAt: drive.posted_at,
    postedAtPrecision: drive.posted_at_precision,
    evaluatedMatches: matchSummary.evaluations,
  });
  runMetrics.recordQueryOpportunity(result.queryMetadata, {
    id: drive.id,
    kind: 'walkin',
    verificationStatus: drive.verification_status,
    postedAt: drive.posted_at,
    postedAtPrecision: drive.posted_at_precision,
    evaluatedMatches: matchSummary.evaluations,
  });
  return 'walkin';
}

async function runDiscovery(runType = 'manual') {
  assertDiscoveryConfigured();
  if (!['manual', 'scheduled'].includes(runType)) {
    throw new AppError(400, 'INVALID_DISCOVERY_RUN_TYPE', 'The discovery run type is invalid.');
  }

  return withDiscoveryLock(async () => {
    const startedAt = Date.now();
    const run = await createRun(runType, 'brave');
    const runMetrics = createDiscoveryRunMetrics({
      provider: 'brave',
      startedAt: new Date(startedAt),
      freshHours: settings.freshHours,
      recentDays: settings.recentDays,
    });
    const seenUrls = new Set();
    let pagesProcessed = 0;
    let pagesFetched = 0;
    let stopReason = null;
    try {
      const profiles = await loadDiscoveryProfiles();
      if (profiles.length === 0) {
        throw new AppError(409, 'DISCOVERY_TARGET_PROFILE_NOT_FOUND', 'The configured discovery user must have an active, verified profile before personalized discovery can run.');
      }
      const runNumber = await DiscoveryRun.count();
      const queries = buildSearchQueries(profiles, settings.maxQueriesPerRun, Math.max(0, runNumber - 1));
      console.info('[discovery][brave] Run started.', {
        runId: run.id,
        runType,
        activeProfiles: profiles.length,
        queriesPlanned: queries.length,
        maxPagesPerQuery: settings.maxPagesPerQuery,
        maxPagesToExtract: settings.maxPagesToExtractPerRun,
      });
      for (const [queryIndex, item] of queries.entries()) {
        const metadata = { queryHash: queryHash(item.query), cohortHash: item.cohortHash, queryKind: item.kind };
        console.info('[discovery][brave] Search query started.', {
          runId: run.id,
          queryIndex: queryIndex + 1,
          queriesPlanned: queries.length,
        });
        for (let offset = 0; offset < settings.maxPagesPerQuery; offset += 1) {
          let resultPage;
          try {
            console.info('[discovery][brave] Search page started.', {
              runId: run.id,
              queryIndex: queryIndex + 1,
              pageIndex: offset + 1,
            });
            resultPage = await searchWeb(item.query, {
              offset,
              freshness: 'pw',
              reserveRequest: () => reserveApiRequest(run, runMetrics, offset === 0),
            });
            pagesFetched += 1;
            console.info('[discovery][brave] Search page received.', {
              runId: run.id,
              queryIndex: queryIndex + 1,
              pageIndex: offset + 1,
              resultCount: resultPage.results.length,
              moreResultsAvailable: resultPage.moreResultsAvailable,
            });
          } catch (error) {
            if (error?.code === 'DISCOVERY_RUN_LIMIT_REACHED' || error?.code === 'DISCOVERY_DAILY_LIMIT_REACHED') {
              stopReason = error.code;
              console.warn('[discovery][brave] Search stopped by request budget.', { runId: run.id, code: stopReason });
              break;
            }
            if (error instanceof DiscoveryProviderError) {
              runMetrics.recordProviderFailure();
              runMetrics.recordFailedRequest();
              runMetrics.recordQueryExecution(metadata, { failures: 1, attempted: offset === 0 });
              await run.update({ error_code: error.code });
              console.warn('[discovery][brave] Search page failed.', {
                runId: run.id,
                queryIndex: queryIndex + 1,
                pageIndex: offset + 1,
                code: error.code,
                retryable: error.retryable,
              });
              if (error.retryable || error.code === 'BRAVE_AUTH_FAILED' || error.code === 'BRAVE_CREDIT_EXHAUSTED') {
                stopReason = error.code;
                break;
              }
              continue;
            }
            throw error;
          }

          await run.increment('results_seen', { by: resultPage.results.length });
          runMetrics.recordResultsReturned(resultPage.results.length);
          runMetrics.recordQueryExecution(metadata, { results: resultPage.results.length, attempted: offset === 0 });
          for (const result of resultPage.results) {
            if (pagesProcessed >= settings.maxPagesToExtractPerRun) break;
            let url;
            try {
              url = new URL(result.url);
            } catch {
              runMetrics.recordRejectedResult(1, metadata);
              continue;
            }
            if (url.protocol !== 'https:' || isBlockedHost(url.hostname)) {
              runMetrics.recordRejectedResult(1, metadata);
              continue;
            }
            const sourceHostName = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
            if (!settings.allowedSourceHosts.some((host) => sourceHostName === host || sourceHostName.endsWith(`.${host}`))) {
              runMetrics.recordRejectedResult(1, metadata);
              continue;
            }
            const normalizedUrl = normalizeSourceUrl(url.toString());
            if (seenUrls.has(normalizedUrl)) continue;
            seenUrls.add(normalizedUrl);
            pagesProcessed += 1;
            runMetrics.recordPageProcessed();
            await run.update({ pages_processed: pagesProcessed });
            console.info('[discovery][brave] Approved page extraction started.', {
              runId: run.id,
              pageIndex: pagesProcessed,
              pageLimit: settings.maxPagesToExtractPerRun,
              sourceHost: sourceHostName,
            });
            try {
              const opportunityType = await processOpportunity({ ...result, url: normalizedUrl, queryMetadata: metadata }, profiles, run, runMetrics);
              console.info('[discovery][brave] Approved page extraction completed.', {
                runId: run.id,
                pageIndex: pagesProcessed,
                sourceHost: sourceHostName,
                outcome: opportunityType || 'no-opportunity',
              });
            } catch (error) {
              if (error instanceof OpportunityExtractionError) {
                if (error.retryable || ['OPENAI_AUTH_FAILED', 'OPENAI_NOT_CONFIGURED'].includes(error.code)) {
                  runMetrics.recordProviderFailure();
                  runMetrics.recordQueryProviderFailure(metadata);
                  if (error.retryable || error.code === 'OPENAI_AUTH_FAILED') runMetrics.recordFailedRequest();
                } else runMetrics.recordRejectedResult(1, metadata);
                await run.update({ error_code: error.code });
                console.warn('[discovery][brave] Approved page extraction failed.', {
                  runId: run.id,
                  pageIndex: pagesProcessed,
                  sourceHost: sourceHostName,
                  code: error.code,
                  retryable: error.retryable,
                });
                if (error.retryable || error.code === 'OPENAI_AUTH_FAILED' || error.code === 'OPENAI_NOT_CONFIGURED') {
                  stopReason = error.code;
                  break;
                }
                continue;
              }
              throw error;
            }
          }
          if (pagesProcessed >= settings.maxPagesToExtractPerRun || stopReason || !resultPage.moreResultsAvailable) break;
        }
        if (pagesProcessed >= settings.maxPagesToExtractPerRun || stopReason) break;
      }
      const metricValues = runMetrics.snapshot(new Date());
      await run.update({
        status: stopReason ? 'partial' : 'succeeded',
        error_code: stopReason,
        ...metricValues,
        finished_at: new Date(),
      });
      console.info('[discovery][brave] Run completed.', {
        runId: run.id,
        status: stopReason ? 'partial' : 'succeeded',
        stopReason,
        queriesPlanned: queries.length,
        queriesAttempted: metricValues.queries_executed,
        pagesFetched,
        pagesProcessed,
        ...Object.fromEntries(Object.entries(metricValues).filter(([name]) => [
          'results_returned', 'unique_jobs_discovered', 'jobs_saved', 'verified_jobs', 'fresh_jobs',
          'email_application_jobs', 'portal_application_jobs', 'walkin_drives', 'duplicate_candidates',
          'rejected_results', 'provider_failures', 'credits_consumed', 'duration_ms',
        ].includes(name))),
      });
      return run.reload();
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(error.code) ? error.code : 'DISCOVERY_RUN_FAILED';
      await run.update({
        status: 'failed',
        error_code: code,
        ...runMetrics.snapshot(new Date()),
        finished_at: new Date(),
      }).catch(() => {});
      console.error('[discovery][brave] Run failed.', {
        runId: run.id,
        code,
        queriesAttempted: runMetrics.snapshot(new Date()).queries_executed,
        pagesFetched,
        pagesProcessed,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  });
}

async function getDiscoveryStatus() {
  const [latestRun, usage, targetProfileCount] = await Promise.all([
    DiscoveryRun.findOne({
      order: [['created_at', 'DESC']],
      attributes: [
        'id', 'provider', 'source_id', 'run_type', 'status', 'api_requests', 'results_seen', 'pages_processed',
        'jobs_saved', 'drives_saved', 'queries_executed', 'results_returned', 'unique_jobs_discovered',
        'verified_jobs', 'fresh_jobs', 'email_application_jobs', 'portal_application_jobs', 'walkin_drives',
        'duplicate_candidates', 'rejected_results', 'provider_failures', 'credits_consumed', 'duration_ms',
        'error_code', 'started_at', 'finished_at',
      ],
    }),
    DiscoveryDailyUsage.findByPk(indiaToday(), { attributes: ['requests_used'] }),
    UserProfile.count({
      include: [{
        model: User,
        as: 'user',
        required: true,
        where: {
          email: DISCOVERY_TARGET_PROFILE_EMAIL,
          status: 'active',
          email_verified_at: { [Op.not]: null },
        },
        attributes: [],
      }],
    }),
  ]);
  return {
    enabled: settings.enabled,
    targetProfileReady: targetProfileCount > 0,
    apiKeyConfigured: Boolean(settings.braveSearchApiKey),
    joobleApiKeyConfigured: settings.joobleApiKeyConfigured,
    openAiConfigured: Boolean(aiSettings.openAiApiKey),
    storageRightsConfirmed: settings.storageRightsConfirmed,
    allowedSourceHostCount: settings.allowedSourceHosts.length,
    canPersistResults: settings.enabled && Boolean(settings.braveSearchApiKey) && settings.storageRightsConfirmed && settings.allowedSourceHosts.length > 0 && Boolean(aiSettings.openAiApiKey),
    emailNotificationsEnabled: settings.emailNotificationsEnabled,
    emailProviderConfigured: emailService.isConfigured(),
    dailyRequestLimit: settings.dailyRequestLimit,
    requestsUsedToday: usage?.requests_used || 0,
    latestRun,
  };
}

module.exports = {
  assertDiscoveryConfigured,
  bravePersistenceConfigured,
  getDiscoveryStatus,
  loadDiscoveryProfiles,
  loadProfiles,
  persistMatches,
  runDiscovery,
};
