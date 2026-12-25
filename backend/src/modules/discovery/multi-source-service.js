'use strict';

const { QueryTypes, Op } = require('sequelize');
const crypto = require('node:crypto');
const AppError = require('../../errors/app-error');
const { sequelize, DiscoverySource, DiscoverySourceCheckpoint, DiscoveryRun, Job, JobObservation } = require('../../models');
const settings = require('../../config/discovery-settings');
const { loadDiscoveryProfiles, persistMatches } = require('./discovery-service');
const { createProviderRegistry } = require('./providers');
const { normalizeAtsJob } = require('./normalize-ats-job');
const { normalizeExternalJob } = require('./normalize-external-job');
const { recordPossibleDuplicates } = require('./duplicate-review-service');
const { ATS_SOURCE_TYPES } = require('../../constants/discovery-constants');
const { createDiscoveryRunMetrics } = require('./discovery-run-metrics');

const LOCK_NAME = 'auto_applier_discovery_v1';

function parseArray(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string');
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function mergeSourceUrls(existing, incoming) {
  return [...new Set([...parseArray(existing), incoming].filter(Boolean))].slice(0, 50);
}

function withDiscoveryLock(task) {
  return (async () => {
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
  })();
}

function assertGloballyEnabled() {
  if (!settings.enabled) {
    throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Set DISCOVERY_ENABLED=true in backend/src/constants/discovery-constants.js and restart the backend.');
  }
}

function checkpointDelayMs(source, failureCount = 0) {
  const normal = source.scan_interval_minutes * 60 * 1000;
  if (failureCount === 0) return normal;
  const backoff = Math.min(normal * (2 ** Math.min(failureCount, 4)), 24 * 60 * 60 * 1000);
  return Math.max(normal, backoff);
}

function sourceIsApproved(source) {
  return source.enabled && source.permission_status === 'approved' && Boolean(source.permission_reference?.trim());
}

function makeJobValues(normalized, existing, now) {
  const postedAt = existing?.posted_at || normalized.posted_at || null;
  const firstSeenAt = existing?.first_seen_at || normalized.first_seen_at || now;
  const values = {
    title: normalized.title,
    company_name: normalized.company_name,
    description: normalized.description,
    requirements: normalized.requirements,
    responsibilities: normalized.responsibilities || existing?.responsibilities || null,
    required_skills: normalized.required_skills,
    preferred_skills: normalized.preferred_skills,
    experience_min_months: normalized.experience_min_months,
    experience_max_months: normalized.experience_max_months,
    experience_min_is_strict: normalized.experience_min_is_strict,
    experience_max_is_strict: normalized.experience_max_is_strict,
    salary_min: normalized.salary_min ?? existing?.salary_min ?? null,
    salary_max: normalized.salary_max ?? existing?.salary_max ?? null,
    salary_currency: normalized.salary_currency,
    employment_type: normalized.employment_type,
    work_mode: normalized.work_mode,
    city: normalized.city,
    state: normalized.state,
    country: normalized.country,
    source_name: existing?.source_name || normalized.source_name,
    source_job_id: existing?.source_job_id || normalized.source_job_id,
    requisition_id: existing?.requisition_id || normalized.requisition_id || null,
    source_url: existing?.source_url || normalized.source_url,
    source_urls: mergeSourceUrls(existing?.source_urls, normalized.source_url),
    fingerprint: existing?.fingerprint || normalized.fingerprint,
    application_method: normalized.application_method,
    hr_email: normalized.hr_email,
    email_application_evidence: normalized.email_application_evidence,
    application_url: normalized.application_url,
    application_deadline: normalized.application_deadline || existing?.application_deadline || null,
    salary_text: normalized.salary_text,
    verification_status: normalized.verification_status,
    risk_status: normalized.risk_status || 'review_required',
    risk_flags: normalized.risk_flags || [],
    field_evidence: normalized.field_evidence,
    posted_at: postedAt,
    posted_at_precision: existing?.posted_at_precision && existing.posted_at_precision !== 'unknown'
      ? existing.posted_at_precision
      : normalized.posted_at_precision,
    first_seen_at: firstSeenAt,
    passing_years: normalized.requirements.passing_years,
    graduation_years_are_strict: normalized.requirements.graduation_years_are_strict,
    last_seen_at: now,
    last_verified_at: normalized.verification_status === 'verified_from_source' ? now : (existing?.last_verified_at || null),
    job_status: normalized.job_status || 'active',
  };
  if (!values.application_url && existing?.application_url) values.application_url = existing.application_url;
  return values;
}

async function saveObservation(source, job, normalized, now, provenance = {}) {
  const sourceId = source?.id || null;
  const sourceKind = provenance.sourceKind || (sourceId ? 'registered_source' : 'tavily_search');
  const sourceName = source?.source_type || provenance.sourceName || normalized.source_name;
  const observationKey = crypto.createHash('sha256')
    .update(sourceId
      ? `${sourceId}:${normalized.source_job_id}`
      : `${sourceKind}:${provenance.userId || ''}:${sourceName}:${normalized.source_job_id}`)
    .digest('hex');
  const [observation, created] = await JobObservation.findOrCreate({
    where: sourceId ? { source_id: sourceId, source_job_id: normalized.source_job_id } : { observation_key: observationKey },
    defaults: {
      job_id: job.id,
      source_id: sourceId,
      source_kind: sourceKind,
      source_name: sourceName,
      submitted_by_user_id: provenance.userId || null,
      observation_key: observationKey,
      source_job_id: normalized.source_job_id,
      source_url: normalized.source_url,
      first_seen_at: now,
      last_seen_at: now,
      source_posted_at: normalized.posted_at,
      posted_at_precision: normalized.posted_at_precision,
      content_hash: normalized.content_hash,
      evidence: normalized.field_evidence,
    },
  });
  if (!created) {
    await observation.update({
      job_id: job.id,
      source_url: normalized.source_url,
      last_seen_at: now,
      source_posted_at: observation.source_posted_at || normalized.posted_at,
      posted_at_precision: normalized.posted_at_precision === 'unknown'
        ? observation.posted_at_precision
        : normalized.posted_at_precision,
      content_hash: normalized.content_hash,
      evidence: normalized.field_evidence,
    });
  }
  return observation;
}

async function saveNormalizedJob(source, normalized, now = new Date(), provenance = {}) {
  let job = await Job.findOne({ where: { source_name: normalized.source_name, source_job_id: normalized.source_job_id } });
  if (!job && normalized.source_url) job = await Job.findOne({ where: { source_url: normalized.source_url } });
  const values = makeJobValues(normalized, job, now);
  let created = false;
  if (job) await job.update(values);
  else {
    try {
      job = await Job.create(values);
      created = true;
    } catch (error) {
      if (error.name !== 'SequelizeUniqueConstraintError') throw error;
      job = await Job.findOne({ where: { source_name: normalized.source_name, source_job_id: normalized.source_job_id } });
      if (!job) throw error;
      await job.update(makeJobValues(normalized, job, now));
    }
  }
  await saveObservation(source, job, normalized, now, provenance);
  const duplicateCandidates = await recordPossibleDuplicates(job);
  return { job, created, duplicateCandidates };
}

async function getProfiles() {
  return loadDiscoveryProfiles();
}

async function scanSourceLocked(source, runType, providers) {
  const scanStartedAt = Date.now();
  const runMetrics = createDiscoveryRunMetrics({
    provider: source.source_type,
    sourceId: source.id,
    startedAt: new Date(scanStartedAt),
    freshHours: settings.freshHours,
    recentDays: settings.recentDays,
  });
  console.info('[discovery][source] Scan started.', { sourceId: source.id, sourceType: source.source_type, runType });
  if (!sourceIsApproved(source)) {
    throw new AppError(403, 'DISCOVERY_SOURCE_NOT_APPROVED', 'Only enabled sources with an approved permission reference can be scanned.');
  }
  const provider = providers.get(source.source_type);
  if (!provider) throw new AppError(503, 'DISCOVERY_PROVIDER_UNAVAILABLE', 'The configured discovery provider is unavailable.');
  const [checkpoint] = await DiscoverySourceCheckpoint.findOrCreate({
    where: { source_id: source.id },
    defaults: { source_id: source.id, updated_at: new Date() },
  });
  const run = await DiscoveryRun.create({
    provider: source.source_type,
    source_id: source.id,
    run_type: runType,
    status: 'running',
    started_at: new Date(scanStartedAt),
  });
  const now = new Date();
  let providerCallStarted = false;
  let providerFetchCompleted = false;
  try {
    const requestLimit = Math.min(source.request_limit_per_run || settings.maxSourceRequestsPerRun, settings.maxSourceRequestsPerRun);
    console.info('[discovery][source] Provider fetch started.', {
      sourceId: source.id,
      sourceType: source.source_type,
      requestLimit,
    });
    providerCallStarted = true;
    runMetrics.recordApiRequests();
    const fetched = await provider.fetchJobs(source, { checkpoint, requestLimit });
    providerFetchCompleted = true;
    const rawJobs = Array.isArray(fetched) ? fetched : (Array.isArray(fetched?.jobs) ? fetched.jobs : []);
    const apiRequests = Array.isArray(fetched) ? 1 : (Number.isSafeInteger(fetched?.apiRequests) ? fetched.apiRequests : 1);
    if (apiRequests > 1) runMetrics.recordApiRequests(apiRequests - 1);
    runMetrics.recordResultsReturned(rawJobs.length);
    if (apiRequests > requestLimit) {
      runMetrics.recordProviderFailure();
      runMetrics.recordFailedRequest();
      throw new AppError(429, 'SOURCE_REQUEST_LIMIT_EXCEEDED', 'The source exceeded its configured request limit.');
    }
    const boundedJobs = rawJobs.slice(0, Math.min(source.result_limit_per_run || settings.maxSourceResultsPerRun, settings.maxSourceResultsPerRun));
    console.info('[discovery][source] Provider fetch completed.', {
      sourceId: source.id,
      sourceType: source.source_type,
      apiRequests,
      resultsReceived: rawJobs.length,
      resultsWithinLimit: boundedJobs.length,
    });
    const profiles = await getProfiles();
    for (const rawJob of boundedJobs) {
      const normalized = ATS_SOURCE_TYPES.includes(source.source_type)
        ? normalizeAtsJob(rawJob, source)
        : normalizeExternalJob(rawJob, source);
      if (!normalized) {
        runMetrics.recordRejectedResult();
        continue;
      }
      const saved = await saveNormalizedJob(source, normalized, now);
      runMetrics.recordPageProcessed();
      const matchSummary = saved.job.verification_status === 'verified_from_source'
        ? await persistMatches(profiles, saved.job, 'job')
        : null;
      runMetrics.recordOpportunity({
        id: saved.job.id,
        created: saved.created,
        verificationStatus: saved.job.verification_status,
        postedAt: saved.job.posted_at,
        postedAtPrecision: saved.job.posted_at_precision,
        applicationMethod: saved.job.application_method,
        hrEmail: saved.job.hr_email,
        applicationUrl: saved.job.application_url,
        duplicateCandidates: saved.duplicateCandidates,
        evaluatedMatches: matchSummary?.evaluations || [],
      });
    }
    const retentionDays = Number.isSafeInteger(source.retention_days) && source.retention_days > 0
      ? source.retention_days
      : settings.defaultSourceRetentionDays;
    const retentionCutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
    await JobObservation.destroy({ where: { source_id: source.id, last_seen_at: { [Op.lt]: retentionCutoff } } });
    await checkpoint.update({
      last_success_at: now,
      next_run_at: new Date(now.getTime() + checkpointDelayMs(source, 0)),
      failure_count: 0,
      last_error_code: null,
      updated_at: now,
    });
    await source.update({ last_scanned_at: now, last_error_code: null });
    const metricValues = runMetrics.snapshot(new Date());
    await run.update({
      status: 'succeeded',
      ...metricValues,
      finished_at: new Date(),
    });
    console.info('[discovery][source] Scan completed.', {
      sourceId: source.id,
      sourceType: source.source_type,
      runType,
      status: 'succeeded',
      apiRequests,
      resultsSeen: rawJobs.length,
      jobsProcessed: metricValues.pages_processed,
      jobsSaved: metricValues.jobs_saved,
      uniqueJobsDiscovered: metricValues.unique_jobs_discovered,
      verifiedJobs: metricValues.verified_jobs,
      freshJobs: metricValues.fresh_jobs,
      duplicateCandidates: metricValues.duplicate_candidates,
      durationMs: Date.now() - scanStartedAt,
    });
    return {
      sourceId: source.id,
      sourceKey: source.source_key,
      provider: source.source_type,
      status: 'succeeded',
      apiRequests,
      resultsSeen: rawJobs.length,
      jobsProcessed: metricValues.pages_processed,
      jobsSaved: metricValues.jobs_saved,
      metrics: metricValues,
    };
  } catch (error) {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(error.code) ? error.code : 'SOURCE_SCAN_FAILED';
    const failureCount = checkpoint.failure_count + 1;
    const retryDelay = checkpointDelayMs(source, failureCount);
    await checkpoint.update({
      next_run_at: new Date(Date.now() + retryDelay),
      failure_count: failureCount,
      last_error_code: code,
      updated_at: new Date(),
    }).catch(() => {});
    await source.update({ last_scanned_at: new Date(), last_error_code: code }).catch(() => {});
    if (providerCallStarted && !providerFetchCompleted) {
      runMetrics.recordProviderFailure();
      runMetrics.recordFailedRequest();
    }
    await run.update({
      status: 'failed',
      error_code: code,
      ...runMetrics.snapshot(new Date()),
      finished_at: new Date(),
    }).catch(() => {});
    console.error('[discovery][source] Scan failed.', {
      sourceId: source.id,
      sourceType: source.source_type,
      runType,
      code,
      failureCount,
      retryDelayMs: retryDelay,
      durationMs: Date.now() - scanStartedAt,
    });
    return {
      sourceId: source.id,
      sourceKey: source.source_key,
      provider: source.source_type,
      status: 'failed',
      errorCode: code,
      metrics: runMetrics.snapshot(new Date()),
    };
  }
}

async function runRegisteredSources({ runType = 'manual', sourceId = null, providers = createProviderRegistry(), now = new Date() } = {}) {
  if (!['manual', 'scheduled'].includes(runType)) throw new AppError(400, 'INVALID_DISCOVERY_RUN_TYPE', 'The discovery run type is invalid.');
  assertGloballyEnabled();
  const where = {
    enabled: true,
    permission_status: 'approved',
    permission_reference: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: '' }] },
  };
  if (sourceId) where.id = sourceId;
  const sources = await DiscoverySource.findAll({
    where,
    include: [{ model: DiscoverySourceCheckpoint, as: 'checkpoint', required: false }],
    order: [['created_at', 'ASC']],
  });
  if (sourceId && sources.length === 0) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The source is not enabled with an approved permission reference.');
  if (runType === 'manual' && sources.length === 0) {
    throw new AppError(409, 'DISCOVERY_NO_APPROVED_SOURCES', 'Add and enable a source with a documented permission reference before starting discovery.');
  }

  const dueSources = runType === 'scheduled'
    ? sources.filter((source) => !source.checkpoint?.next_run_at || new Date(source.checkpoint.next_run_at) <= now)
    : sources;
  if (dueSources.length === 0) {
    if (runType === 'manual') console.info('[discovery][source] Manual source sweep skipped because no enabled approved sources are available.');
    return { status: 'skipped', sourceRuns: [] };
  }

  console.info('[discovery][source] Source sweep started.', { runType, enabledSources: sources.length, dueSources: dueSources.length });
  const sourceRuns = [];
  for (const source of dueSources) {
    const result = await withDiscoveryLock(() => scanSourceLocked(source, runType, providers));
    sourceRuns.push(result);
  }
  const hasFailure = sourceRuns.some((run) => run.status === 'failed');
  const status = hasFailure ? 'partial' : 'succeeded';
  console.info('[discovery][source] Source sweep completed.', {
    runType,
    status,
    sourcesRun: sourceRuns.length,
    sourcesSucceeded: sourceRuns.filter((run) => run.status === 'succeeded').length,
    sourcesFailed: sourceRuns.filter((run) => run.status === 'failed').length,
    jobsSaved: sourceRuns.reduce((total, sourceRun) => total + (Number.isSafeInteger(sourceRun.jobsSaved) ? sourceRun.jobsSaved : 0), 0),
  });
  return { status, sourceRuns };
}

async function getSourceSummary() {
  const [total, approved, enabled] = await Promise.all([
    DiscoverySource.count(),
    DiscoverySource.count({ where: { permission_status: 'approved' } }),
    DiscoverySource.count({ where: {
      enabled: true,
      permission_status: 'approved',
      permission_reference: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: '' }] },
    } }),
  ]);
  return { total, approved, enabled };
}

module.exports = {
  checkpointDelayMs,
  getSourceSummary,
  makeJobValues,
  mergeSourceUrls,
  runRegisteredSources,
  saveNormalizedJob,
  sourceIsApproved,
};
