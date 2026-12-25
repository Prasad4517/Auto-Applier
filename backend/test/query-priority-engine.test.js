'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { queryHash, queryPriorityAdjustment, rankQueries, selectFairQueries } = require('../src/modules/discovery/query-priority-engine');

function hash(character) {
  return character.repeat(64);
}

test('query optimization waits for minimum historical runs and result volume', () => {
  assert.deepEqual(queryPriorityAdjustment(null), { adjustment: 0, reason: 'new_query_exploration' });
  assert.deepEqual(queryPriorityAdjustment({ query_runs: 2, results_returned: 50, relevant_matches: 0, evaluated_matches: 0, verified_jobs: 0 }), {
    adjustment: 0,
    reason: 'insufficient_sample',
  });
  assert.deepEqual(queryPriorityAdjustment({ query_runs: 3, results_returned: 19, relevant_matches: 0, evaluated_matches: 0, verified_jobs: 0 }), {
    adjustment: 0,
    reason: 'insufficient_sample',
  });
});

test('productive and low-yield groups get bounded, explainable priority adjustments', () => {
  assert.deepEqual(queryPriorityAdjustment({ query_runs: 5, results_returned: 40, relevant_matches: 5, evaluated_matches: 20, verified_jobs: 8 }), {
    adjustment: 12,
    reason: 'productive_history',
  });
  assert.deepEqual(queryPriorityAdjustment({ query_runs: 4, results_returned: 30, relevant_matches: 0, evaluated_matches: 20, verified_jobs: 0 }), {
    adjustment: -12,
    reason: 'low_yield_history',
  });
  assert.deepEqual(queryPriorityAdjustment({ query_runs: 4, results_returned: 30, relevant_matches: 2, evaluated_matches: 20, verified_jobs: 2 }), {
    adjustment: 0,
    reason: 'steady_history',
  });
});

test('ranked query metrics match both query and non-identifying cohort hashes', () => {
  const queries = [
    { kind: 'role', query: 'Java developer Pune hiring', cohortHash: hash('a'), priority: 30 },
    { kind: 'role', query: 'React developer Pune hiring', cohortHash: hash('b'), priority: 30 },
  ];
  const ranked = rankQueries(queries, [], {
    now: new Date('2026-12-24T12:00:00.000Z'),
    performance: [{
      query_hash: queryHash(queries[0].query),
      cohort_hash: hash('a'),
      query_runs: 4,
      results_returned: 40,
      relevant_matches: 10,
      evaluated_matches: 20,
      verified_jobs: 8,
    }],
  });
  assert.equal(ranked.find((item) => item.cohortHash === hash('a')).priorityReason, 'productive_history');
  assert.equal(ranked.find((item) => item.cohortHash === hash('b')).priorityReason, 'new_query_exploration');
  assert.equal(ranked.find((item) => item.cohortHash === hash('a')).priorityAdjustment, 12);
});

test('fair selector reserves exploration and prevents one cohort from taking the full budget', () => {
  const queries = [];
  for (let index = 0; index < 12; index += 1) {
    queries.push({
      queryHash: hash(index.toString(16).padStart(1, '0')),
      cohortHash: index < 8 ? hash('a') : index < 10 ? hash('b') : hash('c'),
      kind: index % 2 ? 'role' : 'skill',
      priorityScore: 100 - index,
      priorityReason: index >= 10 ? 'new_query_exploration' : 'productive_history',
    });
  }
  const selected = selectFairQueries(queries, 6);
  assert.equal(selected.length, 6);
  assert.ok(selected.some((item) => item.priorityReason === 'new_query_exploration'));
  const counts = new Map();
  for (const item of selected) counts.set(item.cohortHash, (counts.get(item.cohortHash) || 0) + 1);
  assert.ok(Math.max(...counts.values()) <= 3);
  assert.deepEqual(selected, selectFairQueries(queries, 6));
});

test('fair selector handles a single cohort and invalid limits', () => {
  const items = Array.from({ length: 4 }, (_, index) => ({ queryHash: hash(index.toString()), cohortHash: hash('d'), kind: 'role', priorityScore: 4 - index }));
  assert.equal(selectFairQueries(items, 2).length, 2);
  assert.deepEqual(selectFairQueries(items, 0), []);
  assert.deepEqual(selectFairQueries(null, 4), []);
});

test('fair selector reserves exploration even when the selected groups have low-yield history', () => {
  const queries = [
    { queryHash: hash('1'), cohortHash: hash('a'), kind: 'role', priorityScore: 30, priorityReason: 'low_yield_history' },
    { queryHash: hash('2'), cohortHash: hash('b'), kind: 'role', priorityScore: 29, priorityReason: 'low_yield_history' },
    { queryHash: hash('3'), cohortHash: hash('c'), kind: 'role', priorityScore: 28, priorityReason: 'low_yield_history' },
    { queryHash: hash('4'), cohortHash: hash('d'), kind: 'skill', priorityScore: 5, priorityReason: 'new_query_exploration' },
  ];
  const selected = selectFairQueries(queries, 3);
  assert.equal(selected.length, 3);
  assert.ok(selected.some((item) => item.priorityReason === 'new_query_exploration'));
});
