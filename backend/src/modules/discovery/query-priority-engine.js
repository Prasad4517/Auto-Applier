'use strict';

const crypto = require('node:crypto');

function normalizeQuery(query) {
  return typeof query === 'string'
    ? query.toLocaleLowerCase('en').replace(/["'`(){}\[\]|]/g, ' ').replace(/[^\p{L}\p{N}+#.\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

function queryHash(query) {
  return crypto.createHash('sha256').update(normalizeQuery(query)).digest('hex');
}

function rankQueries(queries, history = [], { now = new Date(), repeatAfterHours = 24 } = {}) {
  const previous = new Map((Array.isArray(history) ? history : []).map((item) => [item.query_hash, item]));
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
    const ranked = { ...query, queryHash: hash, priorityScore: (query.priority || 0) + newBoardBoost + unseenBoost };
    const existing = deduplicated.get(hash);
    if (!existing || ranked.priorityScore > existing.priorityScore) deduplicated.set(hash, ranked);
  }
  return [...deduplicated.values()].sort((a, b) => b.priorityScore - a.priorityScore || a.queryHash.localeCompare(b.queryHash));
}

module.exports = { normalizeQuery, queryHash, rankQueries };
