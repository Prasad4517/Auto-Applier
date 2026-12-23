'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DISCOVERY_RUN_METRIC_FIELDS } = require('../src/constants/discovery-constants');
const { createDiscoveryRunMetrics } = require('../src/modules/discovery/discovery-run-metrics');

const START = new Date('2026-06-10T12:00:00.000Z');
const FINISH = new Date('2026-06-10T12:00:02.500Z');

test('discovery run metrics start at zero and persist empty-run duration and provider', () => {
  const metrics = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START, sourceId: 'source-1' });
  const snapshot = metrics.snapshot(FINISH);

  assert.equal(snapshot.provider, 'tavily');
  assert.equal(snapshot.source_id, 'source-1');
  assert.equal(snapshot.duration_ms, 2500);
  for (const field of DISCOVERY_RUN_METRIC_FIELDS) {
    if (['provider', 'source_id', 'duration_ms'].includes(field)) continue;
    assert.equal(snapshot[field], 0, `${field} should start at zero`);
  }
});

test('discovery run metrics separate raw results from unique and newly created jobs', () => {
  const metrics = createDiscoveryRunMetrics({ provider: 'greenhouse', startedAt: START });
  metrics.recordApiRequests(2);
  metrics.recordResultsReturned(6);
  metrics.recordPageProcessed(3);
  metrics.recordOpportunity({
    id: 'job-1',
    created: true,
    verificationStatus: 'verified_from_source',
    postedAt: '2026-06-10T10:00:00.000Z',
    postedAtPrecision: 'timestamp',
    applicationMethod: 'email',
    hrEmail: 'apply@example.com',
    duplicateCandidates: 1,
  });
  metrics.recordOpportunity({
    id: 'job-1',
    created: false,
    verificationStatus: 'verified_from_source',
    postedAt: '2026-06-10T10:00:00.000Z',
    postedAtPrecision: 'timestamp',
    applicationMethod: 'email',
    hrEmail: 'apply@example.com',
  });
  metrics.recordOpportunity({
    id: 'job-2',
    created: false,
    verificationStatus: 'verified_from_source',
    postedAt: '2026-06-08T12:00:00.000Z',
    postedAtPrecision: 'day',
    applicationMethod: 'website',
    applicationUrl: 'https://example.com/apply',
  });
  metrics.recordOpportunity({ id: 'job-3', postedAt: null, postedAtPrecision: 'unknown' });
  metrics.recordOpportunity({ id: 'drive-1', kind: 'walkin', created: true });
  metrics.recordOpportunity({ id: 'drive-1', kind: 'walkin', created: false });

  const snapshot = metrics.snapshot(FINISH);
  assert.equal(snapshot.results_returned, 6);
  assert.equal(snapshot.results_seen, 6);
  assert.equal(snapshot.pages_processed, 3);
  assert.equal(snapshot.unique_jobs_discovered, 3);
  assert.equal(snapshot.jobs_saved, 1);
  assert.equal(snapshot.verified_jobs, 2);
  assert.equal(snapshot.fresh_jobs, 1);
  assert.equal(snapshot.email_application_jobs, 1);
  assert.equal(snapshot.portal_application_jobs, 1);
  assert.equal(snapshot.walkin_drives, 1);
  assert.equal(snapshot.drives_saved, 1);
  assert.equal(snapshot.duplicate_candidates, 1);
});

test('discovery run metrics record failures, rejections, credits and executed queries independently', () => {
  const metrics = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START });
  metrics.recordApiRequests(2);
  metrics.recordQueryExecuted(2);
  metrics.recordResultsReturned(0);
  metrics.recordProviderFailure();
  metrics.recordRejectedResult(2);
  metrics.recordCreditsConsumed(3);

  const snapshot = metrics.snapshot(FINISH);
  assert.equal(snapshot.api_requests, 2);
  assert.equal(snapshot.queries_executed, 2);
  assert.equal(snapshot.results_returned, 0);
  assert.equal(snapshot.provider_failures, 1);
  assert.equal(snapshot.rejected_results, 2);
  assert.equal(snapshot.credits_consumed, 3);
});

test('metrics for different providers remain isolated', () => {
  const tavily = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START });
  const rss = createDiscoveryRunMetrics({ provider: 'rss', startedAt: START });
  tavily.recordResultsReturned(5);
  tavily.recordCreditsConsumed(4);
  rss.recordResultsReturned(2);

  assert.equal(tavily.snapshot(FINISH).results_returned, 5);
  assert.equal(tavily.snapshot(FINISH).credits_consumed, 4);
  assert.equal(rss.snapshot(FINISH).results_returned, 2);
  assert.equal(rss.snapshot(FINISH).credits_consumed, 0);
});

test('metrics reject unknown providers and invalid counter values', () => {
  assert.throws(() => createDiscoveryRunMetrics({ provider: 'unknown', startedAt: START }), /supported discovery provider/);
  const metrics = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START });
  assert.throws(() => metrics.recordResultsReturned(-1), /non-negative safe integer/);
  assert.throws(() => metrics.snapshot('not-a-date'), /valid date/);
});

test('invalid opportunity observations cannot change duplicate counts', () => {
  const metrics = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START });
  assert.equal(metrics.recordOpportunity({ id: '', duplicateCandidates: 2 }), false);
  assert.throws(() => metrics.recordOpportunity({ id: 'job-1', kind: 'invalid', duplicateCandidates: 3 }), /kind must be job or walkin/);
  assert.equal(metrics.snapshot(FINISH).duplicate_candidates, 0);
});

test('run and query-group quality metrics deduplicate candidate matches and preserve explanations', () => {
  const metrics = createDiscoveryRunMetrics({ provider: 'tavily', startedAt: START });
  const query = {
    queryHash: 'a'.repeat(64),
    cohortHash: 'b'.repeat(64),
    queryKind: 'role',
    priorityScore: 42,
    priorityAdjustment: 12,
    priorityReason: 'productive_history',
  };
  metrics.recordApiRequests(3);
  metrics.recordQueryExecuted();
  metrics.recordQueryExecution(query, { results: 5, credits: 2 });
  metrics.recordExtractionAttempt([query, query]);
  metrics.recordExtractionSuccess(query);
  const evaluations = [
    { profileKey: 'profile-a', relevant: true },
    { profileKey: 'profile-b', relevant: false },
  ];
  metrics.recordOpportunity({
    id: 'job-1',
    verificationStatus: 'verified_from_source',
    postedAt: '2026-06-10T10:00:00.000Z',
    postedAtPrecision: 'timestamp',
    applicationMethod: 'email',
    hrEmail: 'apply@example.test',
    duplicateCandidates: 1,
    evaluatedMatches: evaluations,
  });
  metrics.recordQueryOpportunity(query, {
    id: 'job-1',
    verificationStatus: 'verified_from_source',
    postedAt: '2026-06-10T10:00:00.000Z',
    postedAtPrecision: 'timestamp',
    applicationMethod: 'email',
    hrEmail: 'apply@example.test',
    duplicateCandidates: 1,
    evaluatedMatches: evaluations,
  });

  const run = metrics.snapshot(FINISH);
  const [group] = metrics.queryGroupSnapshot(FINISH);
  assert.equal(run.extraction_attempts, 1);
  assert.equal(run.extraction_successes, 1);
  assert.equal(run.jobs_with_duplicate_candidate, 1);
  assert.equal(run.evaluated_matches, 2);
  assert.equal(run.relevant_matches, 1);
  assert.equal(group.queries_attempted, 1);
  assert.equal(group.results_returned, 5);
  assert.equal(group.extraction_attempts, 1);
  assert.equal(group.extraction_successes, 1);
  assert.equal(group.verified_jobs, 1);
  assert.equal(group.email_application_jobs, 1);
  assert.equal(group.duplicate_candidates, 1);
  assert.equal(group.evaluated_matches, 2);
  assert.equal(group.relevant_matches, 1);
  assert.equal(group.priorityReason, 'productive_history');
});
