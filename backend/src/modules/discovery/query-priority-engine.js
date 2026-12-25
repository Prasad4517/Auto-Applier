'use strict';

const crypto = require('node:crypto');
const {
  DISCOVERY_QUERY_COHORT_NONE,
  DISCOVERY_QUERY_EXPLORATION_SHARE,
  DISCOVERY_QUERY_OPTIMIZATION_MAX_ADJUSTMENT,
  DISCOVERY_QUERY_OPTIMIZATION_MIN_RESULTS,
  DISCOVERY_QUERY_OPTIMIZATION_MIN_RUNS,
} = require('../../constants/discovery-constants');

function normalizeQuery(query) {
  return typeof query === 'string'
    ? query.toLocaleLowerCase('en').replace(/["'`(){}\[\]|]/g, ' ').replace(/[^\p{L}\p{N}+#.\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

function queryHash(query) {
  return crypto.createHash('sha256').update(normalizeQuery(query)).digest('hex');
}

function groupKey(query) {
  const cohort = typeof query?.cohortHash === 'string' && /^[a-f\d]{64}$/i.test(query.cohortHash)
    ? query.cohortHash.toLowerCase()
    : DISCOVERY_QUERY_COHORT_NONE;
  const kind = typeof (query?.kind || query?.queryKind) === 'string'
    ? (query.kind || query.queryKind).toLowerCase()
    : 'unknown';
  return `${cohort}:${kind}`;
}

function performanceKey(queryHashValue, cohortHash) {
  const cohort = typeof cohortHash === 'string' && /^[a-f\d]{64}$/i.test(cohortHash)
    ? cohortHash.toLowerCase()
    : DISCOVERY_QUERY_COHORT_NONE;
  return `${queryHashValue}:${cohort}`;
}

function queryPriorityAdjustment(performance) {
  if (!performance) return { adjustment: 0, reason: 'new_query_exploration' };
  const runs = Number(performance.query_runs) || 0;
  const results = Number(performance.results_returned) || 0;
  if (runs < DISCOVERY_QUERY_OPTIMIZATION_MIN_RUNS || results < DISCOVERY_QUERY_OPTIMIZATION_MIN_RESULTS) {
    return { adjustment: 0, reason: 'insufficient_sample' };
  }
  const evaluated = Number(performance.evaluated_matches) || 0;
  const relevant = Number(performance.relevant_matches) || 0;
  const verified = Number(performance.verified_jobs) || 0;
  const relevanceRate = evaluated > 0 ? relevant / evaluated : 0;
  const verifiedYield = results > 0 ? verified / results : 0;
  if (relevanceRate >= 0.2 || verifiedYield >= 0.15) {
    return { adjustment: DISCOVERY_QUERY_OPTIMIZATION_MAX_ADJUSTMENT, reason: 'productive_history' };
  }
  if (relevanceRate < 0.05 && verifiedYield < 0.05) {
    return { adjustment: -DISCOVERY_QUERY_OPTIMIZATION_MAX_ADJUSTMENT, reason: 'low_yield_history' };
  }
  return { adjustment: 0, reason: 'steady_history' };
}

function rankQueries(queries, history = [], { now = new Date(), repeatAfterHours = 24, performance = [] } = {}) {
  const previous = new Map((Array.isArray(history) ? history : []).map((item) => [item.query_hash, item]));
  const performanceByKey = new Map((Array.isArray(performance) ? performance : []).map((item) => [
    performanceKey(item.query_hash, item.cohort_hash), item,
  ]));
  const interval = Math.max(1, repeatAfterHours) * 60 * 60 * 1000;
  const deduplicated = new Map();
  for (const query of Array.isArray(queries) ? queries : []) {
    const hash = queryHash(query.query);
    if (!hash || !normalizeQuery(query.query)) continue;
    const prior = previous.get(hash);
    const lastRun = prior?.last_executed_at ? new Date(prior.last_executed_at).getTime() : 0;
    const retryAt = prior?.retry_after ? new Date(prior.retry_after).getTime() : 0;
    if (prior?.status === 'running') continue;
    if (retryAt > now.getTime()) continue;
    if (prior?.status !== 'failed' && lastRun > 0 && now.getTime() - lastRun < interval) continue;
    const newBoardBoost = query.newBoard === true ? 250 : 0;
    const unseenBoost = prior ? 0 : 10000;
    const queryPerformance = performanceByKey.get(performanceKey(hash, query.cohortHash));
    const priority = queryPriorityAdjustment(queryPerformance);
    const basePriority = (query.priority || 0) + newBoardBoost + unseenBoost;
    const ranked = {
      ...query,
      queryHash: hash,
      basePriority,
      priorityAdjustment: priority.adjustment,
      priorityReason: priority.reason,
      priorityScore: basePriority + priority.adjustment,
      performanceSample: queryPerformance ? {
        queryRuns: Number(queryPerformance.query_runs) || 0,
        resultsReturned: Number(queryPerformance.results_returned) || 0,
        evaluatedMatches: Number(queryPerformance.evaluated_matches) || 0,
      } : null,
    };
    const existing = deduplicated.get(hash);
    if (!existing || ranked.priorityScore > existing.priorityScore) deduplicated.set(hash, ranked);
  }
  return [...deduplicated.values()].sort((a, b) => b.priorityScore - a.priorityScore || a.queryHash.localeCompare(b.queryHash));
}

function selectFairQueries(queries, maximum) {
  if (!Array.isArray(queries) || !Number.isSafeInteger(maximum) || maximum <= 0) return [];
  const limit = Math.min(maximum, queries.length);
  const groups = new Map();
  for (const query of queries) {
    const key = groupKey(query);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(query);
  }
  const buckets = [...groups.entries()].sort(([leftKey, left], [rightKey, right]) =>
    (right[0]?.priorityScore || 0) - (left[0]?.priorityScore || 0) || leftKey.localeCompare(rightKey));
  const perGroupCap = buckets.length > 1 ? Math.max(1, Math.ceil(limit / 2)) : limit;
  const selected = [];
  const selectedPerGroup = new Map();
  let offset = 0;
  while (selected.length < limit) {
    let added = false;
    for (const [key, items] of buckets) {
      const count = selectedPerGroup.get(key) || 0;
      if (count >= perGroupCap || offset >= items.length) continue;
      selected.push(items[offset]);
      selectedPerGroup.set(key, count + 1);
      added = true;
      if (selected.length >= limit) break;
    }
    if (!added) break;
    offset += 1;
  }
  if (selected.length < limit) {
    const selectedKeys = new Set(selected);
    for (const query of queries) {
      if (selectedKeys.has(query)) continue;
      selected.push(query);
      if (selected.length >= limit) break;
    }
  }

  const explorationLimit = Math.min(limit, Math.ceil(limit * DISCOVERY_QUERY_EXPLORATION_SHARE));
  const exploration = queries.filter((query) => query.priorityReason === 'new_query_exploration' || query.priorityReason === 'insufficient_sample');
  const selectedExploration = selected.filter((query) => query.priorityReason === 'new_query_exploration' || query.priorityReason === 'insufficient_sample').length;
  if (selectedExploration < explorationLimit) {
    const missing = exploration.filter((query) => !selected.includes(query)).slice(0, explorationLimit - selectedExploration);
    for (const query of missing) {
      const replaceIndex = selected.map((item, index) => ({ item, index }))
        .filter(({ item }) => item.priorityReason !== 'new_query_exploration' && item.priorityReason !== 'insufficient_sample')
        .sort((left, right) => (left.item.priorityScore || 0) - (right.item.priorityScore || 0) || right.index - left.index)[0]?.index;
      if (replaceIndex === undefined) break;
      selected.splice(replaceIndex, 1, query);
    }
  }
  return selected.sort((a, b) => b.priorityScore - a.priorityScore || a.queryHash.localeCompare(b.queryHash));
}

module.exports = { normalizeQuery, queryHash, queryPriorityAdjustment, rankQueries, selectFairQueries };
