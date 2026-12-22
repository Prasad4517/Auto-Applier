'use strict';

const { QueryTypes, Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { sequelize, DiscoverySource, DiscoverySourceCheckpoint, DiscoveryRun, Job, JobObservation } = require('../../models');
const settings = require('../../config/discovery-settings');
const { loadProfiles, persistMatches } = require('./discovery-service');
const { createProviderRegistry } = require('./providers');
const { normalizeAtsJob } = require('./normalize-ats-job');
const { recordPossibleDuplicates } = require('./duplicate-review-service');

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
    throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Enable it in backend/.env after source permissions are reviewed.');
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
    responsibilities: existing?.responsibilities || null,
    required_skills: normalized.required_skills,
    preferred_skills: normalized.preferred_skills,
    experience_min_months: normalized.experience_min_months,
    experience_max_months: normalized.experience_max_months,
    experience_min_is_strict: normalized.experience_min_is_strict,
    experience_max_is_strict: normalized.experience_max_is_strict,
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
    last_verified_at: now,
    job_status: 'active',
  };
  if (!values.application_url && existing?.application_url) values.application_url = existing.application_url;
  return values;
}

async function saveObservation(source, job, normalized, now) {
  const [observation, created] = await JobObservation.findOrCreate({
    where: { source_id: source.id, source_job_id: normalized.source_job_id },
    defaults: {
      job_id: job.id,
      source_id: source.id,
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

async function saveNormalizedJob(source, normalized, now) {
  let job = await Job.findOne({ where: { source_name: normalized.source_name, source_job_id: normalized.source_job_id } });
  if (!job) job = await Job.findOne({ where: { source_url: normalized.source_url } });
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
  await saveObservation(source, job, normalized, now);
  await recordPossibleDuplicates(job);
  return { job, created };
}

async function getProfiles() {
  return loadProfiles();
}

async function scanSourceLocked(source, runType, providers) {
  if (!sourceIsApproved(source)) {
    throw new AppError(403, 'DISCOVERY_SOURCE_NOT_APPROVED', 'Only enabled sources with an approved permission reference can be scanned.');
  }
  const provider = providers.get(source.source_type);
  if (!provider) throw new AppError(503, 'DISCOVERY_PROVIDER_UNAVAILABLE', 'The configured discovery provider is unavailable.');
  const [checkpoint] = await DiscoverySourceCheckpoint.findOrCreate({
    where: { source_id: source.id },
    defaults: { source_id: source.id, updated_at: new Date() },
  });
  const run = await DiscoveryRun.create({ run_type: runType, status: 'running', started_at: new Date() });
  const now = new Date();
  try {
    const rawJobs = await provider.fetchJobs(source);
    const profiles = await getProfiles();
    let jobsSaved = 0;
    let processed = 0;
    for (const rawJob of rawJobs) {
      const normalized = normalizeAtsJob(rawJob, source);
      if (!normalized) continue;
      const saved = await saveNormalizedJob(source, normalized, now);
      processed += 1;
      if (saved.created) jobsSaved += 1;
      await persistMatches(profiles, saved.job, 'job');
    }
    await checkpoint.update({
      last_success_at: now,
      next_run_at: new Date(now.getTime() + checkpointDelayMs(source, 0)),
      failure_count: 0,
      last_error_code: null,
      updated_at: now,
    });
    await source.update({ last_scanned_at: now, last_error_code: null });
    await run.update({
      status: 'succeeded',
      api_requests: 1,
      results_seen: rawJobs.length,
      pages_processed: processed,
      jobs_saved: jobsSaved,
      finished_at: new Date(),
    });
    return { sourceId: source.id, sourceKey: source.source_key, status: 'succeeded', resultsSeen: rawJobs.length, jobsProcessed: processed, jobsSaved };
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
    await run.update({ status: 'failed', error_code: code, finished_at: new Date() }).catch(() => {});
    console.error('[discovery] ATS source scan failed:', source.source_key, code);
    return { sourceId: source.id, sourceKey: source.source_key, status: 'failed', errorCode: code };
  }
}

async function runRegisteredSources({ runType = 'manual', sourceId = null, providers = createProviderRegistry(), now = new Date() } = {}) {
  if (!['manual', 'scheduled'].includes(runType)) throw new AppError(400, 'INVALID_DISCOVERY_RUN_TYPE', 'The discovery run type is invalid.');
  assertGloballyEnabled();
  const where = { enabled: true, permission_status: 'approved', permission_reference: { [Op.ne]: null } };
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
  if (dueSources.length === 0) return { status: 'skipped', sourceRuns: [] };

  const sourceRuns = [];
  for (const source of dueSources) {
    const result = await withDiscoveryLock(() => scanSourceLocked(source, runType, providers));
    sourceRuns.push(result);
  }
  const hasFailure = sourceRuns.some((run) => run.status === 'failed');
  return { status: hasFailure ? 'partial' : 'succeeded', sourceRuns };
}

async function getSourceSummary() {
  const [total, approved, enabled] = await Promise.all([
    DiscoverySource.count(),
    DiscoverySource.count({ where: { permission_status: 'approved' } }),
    DiscoverySource.count({ where: { enabled: true, permission_status: 'approved', permission_reference: { [Op.ne]: null } } }),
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
