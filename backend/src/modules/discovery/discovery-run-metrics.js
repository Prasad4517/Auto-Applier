'use strict';

const {
  DISCOVERY_PROVIDER_TYPES,
  DISCOVERY_QUERY_COHORT_NONE,
  DISCOVERY_RUN_METRIC_FIELDS,
} = require('../../constants/discovery-constants');
const { classifyFreshness } = require('./freshness');

const PRIORITY_REASONS = Object.freeze([
  'new_query_exploration', 'insufficient_sample', 'productive_history',
  'low_yield_history', 'steady_history', 'unadjusted',
]);

function timestamp(value, field) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${field} must be a valid date.`);
  return date;
}

function countValue(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${field} must be a non-negative safe integer.`);
  return value;
}

function queryMetadata(metadata = {}) {
  const {
    queryHash, cohortHash, queryKind, priorityScore, priorityAdjustment, priorityReason,
  } = metadata && typeof metadata === 'object' ? metadata : {};
  if (typeof queryHash !== 'string' || !/^[a-f\d]{64}$/i.test(queryHash)) return null;
  const normalizedCohortHash = typeof cohortHash === 'string' && /^[a-f\d]{64}$/i.test(cohortHash)
    ? cohortHash.toLowerCase()
    : DISCOVERY_QUERY_COHORT_NONE;
  const kind = typeof queryKind === 'string' && /^[a-z\d_]{1,40}$/i.test(queryKind) ? queryKind.toLowerCase() : 'unknown';
  const score = Number.isSafeInteger(priorityScore) ? priorityScore : 0;
  const adjustment = Number.isSafeInteger(priorityAdjustment) ? priorityAdjustment : 0;
  return {
    queryHash: queryHash.toLowerCase(),
    cohortHash: normalizedCohortHash,
    queryKind: kind,
    priorityScore: score,
    priorityAdjustment: adjustment,
    priorityReason: PRIORITY_REASONS.includes(priorityReason) ? priorityReason : 'unadjusted',
  };
}

function matchKey(jobId, profileKey) {
  const profile = String(profileKey ?? '').trim();
  return profile ? `${jobId}:${profile}` : '';
}

function createDiscoveryRunMetrics({
  provider,
  sourceId = null,
  startedAt = new Date(),
  freshHours = 48,
  recentDays = 7,
} = {}) {
  if (!DISCOVERY_PROVIDER_TYPES.includes(provider)) throw new TypeError('A supported discovery provider is required.');
  const started = timestamp(startedAt, 'startedAt');
  const jobs = new Map();
  const drives = new Map();
  const evaluatedMatchKeys = new Set();
  const relevantMatchKeys = new Set();
  const queryGroups = new Map();
  let apiRequests = 0;
  let queriesExecuted = 0;
  let resultsReturned = 0;
  let pagesProcessed = 0;
  let duplicateCandidates = 0;
  let rejectedResults = 0;
  let providerFailures = 0;
  let failedRequests = 0;
  let creditsConsumed = 0;
  let extractionAttempts = 0;
  let extractionSuccesses = 0;

  function add(current, count, field) {
    return current + countValue(count, field);
  }

  function getQueryGroup(metadata) {
    const normalized = queryMetadata(metadata);
    if (!normalized) return null;
    const key = `${normalized.queryHash}:${normalized.cohortHash}:${normalized.queryKind}`;
    if (!queryGroups.has(key)) {
      queryGroups.set(key, {
        ...normalized,
        queriesAttempted: 0,
        resultsReturned: 0,
        failedRequests: 0,
        extractionAttempts: 0,
        extractionSuccesses: 0,
        duplicateCandidates: 0,
        rejectedResults: 0,
        evaluatedMatchKeys: new Set(),
        relevantMatchKeys: new Set(),
        jobs: new Map(),
      });
    }
    return queryGroups.get(key);
  }

  function getQueryGroups(metadata) {
    const entries = Array.isArray(metadata) ? metadata : [metadata];
    return [...new Set(entries.map(getQueryGroup).filter(Boolean))];
  }

  function recordMatches(evaluations, jobId, group = null) {
    if (!Array.isArray(evaluations)) return;
    for (const evaluation of evaluations) {
      const key = matchKey(jobId, evaluation?.profileKey);
      if (!key) continue;
      if (!evaluatedMatchKeys.has(key)) evaluatedMatchKeys.add(key);
      if (evaluation?.relevant === true) relevantMatchKeys.add(key);
      if (group) {
        group.evaluatedMatchKeys.add(key);
        if (evaluation?.relevant === true) group.relevantMatchKeys.add(key);
      }
    }
  }

  function recordOpportunity({
    id,
    kind = 'job',
    created = false,
    verificationStatus = null,
    postedAt = null,
    postedAtPrecision = null,
    applicationMethod = null,
    hrEmail = null,
    applicationUrl = null,
    duplicateCandidates: duplicateCount = 0,
    evaluatedMatches = [],
  } = {}) {
    const opportunityId = typeof id === 'string' ? id.trim() : '';
    if (!opportunityId) return false;
    if (!['job', 'walkin'].includes(kind)) throw new TypeError('kind must be job or walkin.');
    duplicateCandidates = add(duplicateCandidates, duplicateCount, 'duplicateCandidates');
    const collection = kind === 'walkin' ? drives : jobs;
    const previous = collection.get(opportunityId) || {};
    collection.set(opportunityId, {
      created: previous.created === true || created === true,
      verificationStatus: verificationStatus || previous.verificationStatus || null,
      postedAt: postedAt || previous.postedAt || null,
      postedAtPrecision: postedAtPrecision || previous.postedAtPrecision || 'unknown',
      applicationMethod: applicationMethod || previous.applicationMethod || null,
      hasHrEmail: Boolean(hrEmail) || previous.hasHrEmail === true,
      hasApplicationUrl: Boolean(applicationUrl) || previous.hasApplicationUrl === true,
      hasDuplicateCandidate: duplicateCount > 0 || previous.hasDuplicateCandidate === true,
    });
    recordMatches(evaluatedMatches, opportunityId);
    return !previous.created && created === true;
  }

  function recordQueryExecution(metadata = {}, { results = 0, failures = 0, credits = 0, attempted = true } = {}) {
    const group = getQueryGroup(metadata);
    if (!group) return false;
    if (attempted) group.queriesAttempted = add(group.queriesAttempted, 1, 'queriesAttempted');
    group.resultsReturned = add(group.resultsReturned, results, 'resultsReturned');
    group.failedRequests = add(group.failedRequests, failures, 'failedRequests');
    group.creditsConsumed = add(group.creditsConsumed || 0, credits, 'creditsConsumed');
    return true;
  }

  function recordQueryOpportunity(metadata = {}, opportunity = {}) {
    const opportunityId = typeof opportunity.id === 'string' ? opportunity.id.trim() : '';
    const groups = getQueryGroups(metadata);
    if (groups.length === 0 || !opportunityId) return false;
    for (const group of groups) {
      const previous = group.jobs.get(opportunityId) || {};
      group.jobs.set(opportunityId, {
        verificationStatus: opportunity.verificationStatus || previous.verificationStatus || null,
        postedAt: opportunity.postedAt || previous.postedAt || null,
        postedAtPrecision: opportunity.postedAtPrecision || previous.postedAtPrecision || 'unknown',
        applicationMethod: opportunity.applicationMethod || previous.applicationMethod || null,
        hasHrEmail: Boolean(opportunity.hrEmail) || previous.hasHrEmail === true,
        hasDuplicateCandidate: (opportunity.duplicateCandidates || 0) > 0 || previous.hasDuplicateCandidate === true,
      });
      group.duplicateCandidates = add(group.duplicateCandidates, opportunity.duplicateCandidates || 0, 'duplicateCandidates');
      recordMatches(opportunity.evaluatedMatches, opportunityId, group);
    }
    return true;
  }

  function recordExtractionAttempt(metadata = null) {
    extractionAttempts = add(extractionAttempts, 1, 'extractionAttempts');
    for (const group of getQueryGroups(metadata)) group.extractionAttempts = add(group.extractionAttempts, 1, 'extractionAttempts');
  }

  function recordExtractionSuccess(metadata = null) {
    extractionSuccesses = add(extractionSuccesses, 1, 'extractionSuccesses');
    for (const group of getQueryGroups(metadata)) group.extractionSuccesses = add(group.extractionSuccesses, 1, 'extractionSuccesses');
  }

  function recordRejectedResult(count = 1, metadata = null) {
    rejectedResults = add(rejectedResults, count, 'rejectedResults');
    for (const group of getQueryGroups(metadata)) group.rejectedResults = add(group.rejectedResults, count, 'rejectedResults');
  }

  function recordQueryProviderFailure(metadata = null, count = 1) {
    for (const group of getQueryGroups(metadata)) group.failedRequests = add(group.failedRequests, count, 'failedRequests');
  }

  function snapshot(finishedAt = new Date()) {
    const finished = timestamp(finishedAt, 'finishedAt');
    const uniqueJobs = [...jobs.values()];
    const uniqueDrives = [...drives.values()];
    const isFresh = (job) => classifyFreshness(
      job.postedAt,
      job.postedAtPrecision,
      finished,
      freshHours,
      recentDays,
    ).status === 'fresh';
    const freshJobs = uniqueJobs.filter(isFresh).length;
    const values = {
      provider,
      source_id: sourceId,
      api_requests: apiRequests,
      results_seen: resultsReturned,
      pages_processed: pagesProcessed,
      jobs_saved: uniqueJobs.filter((job) => job.created).length,
      drives_saved: uniqueDrives.filter((drive) => drive.created).length,
      queries_executed: queriesExecuted,
      results_returned: resultsReturned,
      unique_jobs_discovered: uniqueJobs.length,
      verified_jobs: uniqueJobs.filter((job) => job.verificationStatus === 'verified_from_source').length,
      fresh_jobs: freshJobs,
      email_application_jobs: uniqueJobs.filter((job) => job.applicationMethod === 'email' && job.hasHrEmail).length,
      portal_application_jobs: uniqueJobs.filter((job) => job.applicationMethod === 'website' && job.hasApplicationUrl).length,
      walkin_drives: uniqueDrives.length,
      duplicate_candidates: duplicateCandidates,
      rejected_results: rejectedResults,
      provider_failures: providerFailures,
      failed_requests: failedRequests,
      credits_consumed: creditsConsumed,
      extraction_attempts: extractionAttempts,
      extraction_successes: extractionSuccesses,
      jobs_with_duplicate_candidate: uniqueJobs.filter((job) => job.hasDuplicateCandidate).length,
      evaluated_matches: evaluatedMatchKeys.size,
      relevant_matches: relevantMatchKeys.size,
      duration_ms: Math.max(0, finished.getTime() - started.getTime()),
    };
    return Object.fromEntries(DISCOVERY_RUN_METRIC_FIELDS.map((field) => [field, values[field]]));
  }

  function queryGroupSnapshot(finishedAt = new Date()) {
    const finished = timestamp(finishedAt, 'finishedAt');
    return [...queryGroups.values()].map((group) => {
      const jobsInGroup = [...group.jobs.values()];
      const verifiedJobs = jobsInGroup.filter((job) => job.verificationStatus === 'verified_from_source');
      const freshVerifiedJobs = verifiedJobs.filter((job) => classifyFreshness(
        job.postedAt,
        job.postedAtPrecision,
        finished,
        freshHours,
        recentDays,
      ).status === 'fresh').length;
      return {
        queryHash: group.queryHash,
        cohortHash: group.cohortHash,
        queryKind: group.queryKind,
        priorityScore: group.priorityScore,
        priorityAdjustment: group.priorityAdjustment,
        priorityReason: group.priorityReason,
        queries_attempted: group.queriesAttempted,
        results_returned: group.resultsReturned,
        failed_requests: group.failedRequests,
        extraction_attempts: group.extractionAttempts,
        extraction_successes: group.extractionSuccesses,
        verified_jobs: verifiedJobs.length,
        fresh_verified_jobs: freshVerifiedJobs,
        email_application_jobs: verifiedJobs.filter((job) => job.applicationMethod === 'email' && job.hasHrEmail).length,
        duplicate_candidates: group.duplicateCandidates,
        jobs_with_duplicate_candidate: jobsInGroup.filter((job) => job.hasDuplicateCandidate).length,
        rejected_results: group.rejectedResults,
        evaluated_matches: group.evaluatedMatchKeys.size,
        relevant_matches: group.relevantMatchKeys.size,
        credits_consumed: group.creditsConsumed || 0,
      };
    });
  }

  return {
    recordApiRequests(count = 1) { apiRequests = add(apiRequests, count, 'apiRequests'); },
    recordQueryExecuted(count = 1) { queriesExecuted = add(queriesExecuted, count, 'queriesExecuted'); },
    recordResultsReturned(count = 1) { resultsReturned = add(resultsReturned, count, 'resultsReturned'); },
    recordPageProcessed(count = 1) { pagesProcessed = add(pagesProcessed, count, 'pagesProcessed'); },
    recordProviderFailure(count = 1) { providerFailures = add(providerFailures, count, 'providerFailures'); },
    recordFailedRequest(count = 1) { failedRequests = add(failedRequests, count, 'failedRequests'); },
    recordRejectedResult,
    recordQueryProviderFailure,
    recordCreditsConsumed(count = 1) { creditsConsumed = add(creditsConsumed, count, 'creditsConsumed'); },
    recordExtractionAttempt,
    recordExtractionSuccess,
    recordOpportunity,
    recordQueryExecution,
    recordQueryOpportunity,
    snapshot,
    queryGroupSnapshot,
  };
}

module.exports = { createDiscoveryRunMetrics, queryMetadata };
