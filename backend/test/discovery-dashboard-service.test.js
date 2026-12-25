'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  aggregateQueryMetricRows,
  parseDashboardFilters,
  qualityRate,
  sourceHealthState,
  summarizeAggregate,
} = require('../src/modules/discovery/discovery-dashboard-service');

const NOW = new Date('2026-12-24T12:00:00.000Z');

test('dashboard periods use UTC and custom ranges require valid bounded dates', () => {
  const today = parseDashboardFilters({ period: 'today' }, NOW);
  assert.equal(today.from.toISOString(), '2026-12-24T00:00:00.000Z');
  assert.equal(today.to.toISOString(), NOW.toISOString());
  const custom = parseDashboardFilters({ period: 'custom', from: '2026-12-20', to: '2026-12-24' }, NOW);
  assert.equal(custom.to.toISOString(), NOW.toISOString());
  assert.throws(() => parseDashboardFilters({ period: 'custom', from: '2026-12-01' }, NOW), { code: 'INVALID_DISCOVERY_DASHBOARD_FILTER' });
  assert.throws(() => parseDashboardFilters({ period: 'custom', from: '2026-09-01', to: '2026-12-24' }, NOW), { code: 'INVALID_DISCOVERY_DASHBOARD_FILTER' });
  assert.throws(() => parseDashboardFilters({ period: 'today', from: '2026-12-01' }, NOW), { code: 'INVALID_DISCOVERY_DASHBOARD_FILTER' });
});

test('dashboard filters reject unknown provider, source type, status and pagination bounds', () => {
  for (const query of [
    { provider: 'unknown' },
    { sourceType: 'unknown' },
    { status: 'unknown' },
    { page: '0' },
    { pageSize: '101' },
  ]) assert.throws(() => parseDashboardFilters(query, NOW), { code: 'INVALID_DISCOVERY_DASHBOARD_FILTER' });
});

test('quality rates preserve numerator and denominator and return insufficient data for zero samples', () => {
  assert.deepEqual(qualityRate(0, 0), { value: null, state: 'insufficient_data', numerator: 0, denominator: 0 });
  assert.deepEqual(qualityRate(0, 8), { value: 0, state: 'measured', numerator: 0, denominator: 8 });
  assert.deepEqual(qualityRate(3, 4), { value: 75, state: 'measured', numerator: 3, denominator: 4 });
});

test('legacy run aggregates distinguish unmeasured counters from measured zeroes', () => {
  const legacy = summarizeAggregate({ run_count: '2', unique_jobs_discovered: null, unique_jobs_discovered_measured_runs: 0 });
  const emptyMeasured = summarizeAggregate({ run_count: '1', unique_jobs_discovered: '0', unique_jobs_discovered_measured_runs: '1' });
  assert.equal(legacy.values.unique_jobs_discovered, null);
  assert.equal(emptyMeasured.values.unique_jobs_discovered, 0);
  assert.equal(legacy.quality.extractionSuccessRate.state, 'insufficient_data');
});

test('query quality rates use explicit denominators without division by zero', () => {
  const { totals, rates } = aggregateQueryMetricRows([{
    results_returned: '12', extraction_attempts: '4', extraction_successes: '3', verified_jobs: '2',
    fresh_verified_jobs: '1', email_application_jobs: '1', jobs_with_duplicate_candidate: '1',
    evaluated_matches: '5', relevant_matches: '2', failed_requests: '1', queries_attempted: '2',
  }]);
  assert.equal(totals.results_returned, 12);
  assert.equal(rates.extractionSuccessRate.value, 75);
  assert.equal(rates.sourceVerificationRate.value, 66.67);
  assert.equal(rates.emailDiscoveryRate.value, 50);
  assert.equal(rates.duplicateCandidateRate.value, 33.33);
  assert.equal(rates.relevanceRate.value, 40);
  assert.equal(rates.freshnessRate.value, 50);
  assert.equal(rates.failureRate.value, 16.67);
  assert.equal(aggregateQueryMetricRows([]).rates.relevanceRate.value, null);
});

test('source health distinguishes permission, configuration, scan and retry states', () => {
  const base = { permission_status: 'approved', permission_reference: 'reviewed', enabled: true, source_type: 'rss' };
  const future = new Date('2026-12-24T13:00:00.000Z');
  assert.equal(sourceHealthState({ ...base, permission_status: 'blocked' }, null, null, NOW), 'blocked');
  assert.equal(sourceHealthState({ ...base, permission_status: 'pending_review' }, null, null, NOW), 'pending_review');
  assert.equal(sourceHealthState({ ...base, enabled: false }, null, null, NOW), 'disabled');
  assert.equal(sourceHealthState({ ...base, source_type: 'jooble' }, null, null, NOW, false), 'not_configured');
  assert.equal(sourceHealthState(base, null, null, NOW), 'never_scanned');
  assert.equal(sourceHealthState(base, { failure_count: 1, next_run_at: future }, null, NOW), 'backoff');
  assert.equal(sourceHealthState(base, { failure_count: 1, next_run_at: future }, { status: 'failed' }, NOW), 'backoff');
  assert.equal(sourceHealthState(base, { failure_count: 1 }, { status: 'failed' }, NOW), 'failed');
  assert.equal(sourceHealthState(base, { failure_count: 1 }, { status: 'partial' }, NOW), 'degraded');
  assert.equal(sourceHealthState(base, { failure_count: 0 }, { status: 'succeeded' }, NOW), 'healthy');
});
