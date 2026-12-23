'use strict';

const crypto = require('node:crypto');
const { Op } = require('sequelize');
const {
  sequelize,
  DiscoveryProviderUsage,
  DiscoverySearchQuery,
  DiscoverySearchResult,
  DiscoverySearchResultQuery,
  DiscoveryQueryMetric,
} = require('../../models');
const { classifySearchResult } = require('./provider-query-engine');
const { isBlockedHost } = require('./content-extractor');
const { DISCOVERY_QUERY_COHORT_NONE } = require('../../constants/discovery-constants');

const USAGE_SNAPSHOT_TTL_MS = 10 * 60 * 1000;

function usageMonth(at) {
  return `${at.toISOString().slice(0, 7)}-01`;
}

function hashUrl(url) {
  return crypto.createHash('sha256').update(url).digest('hex');
}

function externalRemaining(usage) {
  const remaining = [];
  if (Number.isSafeInteger(usage?.keyUsage) && Number.isSafeInteger(usage?.keyLimit)) {
    remaining.push(Math.max(0, usage.keyLimit - usage.keyUsage));
  }
  if (Number.isSafeInteger(usage?.accountPlanUsage) && Number.isSafeInteger(usage?.accountPlanLimit)) {
    remaining.push(Math.max(0, usage.accountPlanLimit - usage.accountPlanUsage));
  }
  return remaining.length ? Math.min(...remaining) : null;
}

function asCount(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

async function getUsageRow(provider, at, transaction) {
  const [row] = await DiscoveryProviderUsage.findOrCreate({
    where: { provider, usage_month: usageMonth(at) },
    defaults: { provider, usage_month: usageMonth(at), request_count: 0, credits_used: 0, credits_reserved: 0 },
    transaction,
  });
  await row.reload({ transaction, lock: transaction?.LOCK?.UPDATE });
  return row;
}

function createProviderQueryRepository() {
  return {
    async getRunRotation(provider) {
      return DiscoverySearchQuery.count({ where: { provider } });
    },

    async findQueries(provider, hashes) {
      if (!hashes.length) return [];
      return DiscoverySearchQuery.findAll({
        where: { provider, query_hash: { [Op.in]: hashes } },
        attributes: ['query_hash', 'status', 'last_executed_at', 'retry_after'],
      });
    },

    async getQueryPerformance(provider, queries, since) {
      const pairs = [...new Map((Array.isArray(queries) ? queries : []).map((query) => {
        const queryHash = query?.queryHash || query?.query_hash;
        if (typeof queryHash !== 'string' || !/^[a-f\d]{64}$/i.test(queryHash)) return null;
        const cohortHash = typeof query?.cohortHash === 'string' && /^[a-f\d]{64}$/i.test(query.cohortHash)
          ? query.cohortHash.toLowerCase()
          : DISCOVERY_QUERY_COHORT_NONE;
        return [`${queryHash.toLowerCase()}:${cohortHash}`, { query_hash: queryHash.toLowerCase(), cohort_hash: cohortHash }];
      }).filter(Boolean)).values()];
      if (pairs.length === 0) return [];
      return DiscoveryQueryMetric.findAll({
        where: {
          provider,
          created_at: { [Op.gte]: since },
          [Op.or]: pairs,
        },
        attributes: [
          'query_hash', 'cohort_hash',
          [sequelize.fn('SUM', sequelize.col('queries_attempted')), 'query_runs'],
          [sequelize.fn('SUM', sequelize.col('results_returned')), 'results_returned'],
          [sequelize.fn('SUM', sequelize.col('evaluated_matches')), 'evaluated_matches'],
          [sequelize.fn('SUM', sequelize.col('relevant_matches')), 'relevant_matches'],
          [sequelize.fn('SUM', sequelize.col('verified_jobs')), 'verified_jobs'],
        ],
        group: ['query_hash', 'cohort_hash'],
        raw: true,
      });
    },

    async getFreshProviderUsage(provider, fetchUsage, at) {
      let row = await DiscoveryProviderUsage.findOne({ where: { provider, usage_month: usageMonth(at) } });
      if (row?.usage_snapshot_at && at.getTime() - new Date(row.usage_snapshot_at).getTime() < USAGE_SNAPSHOT_TTL_MS) {
        return row.usage_snapshot || {};
      }
      const snapshot = await fetchUsage();
      if (!snapshot || typeof snapshot !== 'object') throw new Error('Provider usage could not be read.');
      const keyUsage = Number.isSafeInteger(snapshot.keyUsage) ? snapshot.keyUsage : null;
      const keyLimit = Number.isSafeInteger(snapshot.keyLimit) ? snapshot.keyLimit : null;
      const accountUsage = Number.isSafeInteger(snapshot.accountPlanUsage) ? snapshot.accountPlanUsage : null;
      const accountLimit = Number.isSafeInteger(snapshot.accountPlanLimit) ? snapshot.accountPlanLimit : null;
      if (!row) {
        const [created] = await DiscoveryProviderUsage.findOrCreate({
          where: { provider, usage_month: usageMonth(at) },
          defaults: { provider, usage_month: usageMonth(at), request_count: 0, credits_used: 0, credits_reserved: 0 },
        });
        row = created;
      }
      await row.update({
        provider_reported_usage: keyUsage,
        provider_reported_limit: keyLimit,
        account_reported_usage: accountUsage,
        account_reported_limit: accountLimit,
        usage_snapshot: snapshot,
        usage_snapshot_at: at,
      });
      return snapshot;
    },

    async beginQuery({ provider, query, estimatedCredits, providerUsage, budget, at }) {
      return sequelize.transaction(async (transaction) => {
        const usage = await getUsageRow(provider, at, transaction);
        const existing = await DiscoverySearchQuery.findOne({
          where: { provider, query_hash: query.queryHash },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        const intervalMs = Math.max(1, Number(budget.repeatAfterHours) || 1) * 60 * 60 * 1000;
        const lastRunAt = existing?.last_executed_at ? new Date(existing.last_executed_at).getTime() : 0;
        if (existing?.status === 'running') return { allowed: false, code: 'QUERY_ALREADY_RUNNING' };
        if (existing?.retry_after && new Date(existing.retry_after).getTime() > at.getTime()) {
          return { allowed: false, code: 'QUERY_RETRY_BACKOFF' };
        }
        if (existing?.status !== 'failed' && lastRunAt && at.getTime() - lastRunAt < intervalMs) {
          return { allowed: false, code: 'QUERY_COOLDOWN' };
        }

        const requestLimit = asCount(budget.monthlyRequestLimit);
        if (requestLimit === 0 || usage.request_count >= requestLimit) return { allowed: false, code: 'PROVIDER_MONTHLY_REQUEST_BUDGET_EXHAUSTED' };
        if (provider === 'tavily') {
          const creditLimit = asCount(budget.monthlyCreditLimit);
          const reserve = asCount(budget.safetyReserve);
          const localRemaining = Math.max(0, creditLimit - reserve
            - usage.credits_used - usage.credits_reserved
            - (usage.extract_credits_used || 0) - (usage.extract_credits_reserved || 0));
          if (creditLimit === 0 || estimatedCredits > localRemaining) {
            return { allowed: false, code: 'TAVILY_LOCAL_CREDIT_BUDGET_EXHAUSTED' };
          }
          const remoteRemaining = externalRemaining(providerUsage);
          if (remoteRemaining !== null && estimatedCredits > Math.max(0, remoteRemaining - reserve)) {
            return { allowed: false, code: 'TAVILY_PROVIDER_CREDIT_BUDGET_EXHAUSTED' };
          }
        }

        let queryRow = existing;
        if (!queryRow) {
          [queryRow] = await DiscoverySearchQuery.findOrCreate({
            where: { provider, query_hash: query.queryHash },
            defaults: {
              provider,
              query_hash: query.queryHash,
              cohort_hash: query.cohortHash,
              query_kind: query.kind,
              priority_score: query.priorityScore || query.priority || 0,
              status: 'running',
              attempt_count: 1,
              last_executed_at: at,
              reservation_credits: estimatedCredits,
            },
            transaction,
          });
        } else {
          await queryRow.update({
            cohort_hash: query.cohortHash,
            query_kind: query.kind,
            priority_score: query.priorityScore || query.priority || 0,
            status: 'running',
            attempt_count: queryRow.attempt_count + 1,
            result_count: 0,
            credits_consumed: 0,
            reservation_credits: estimatedCredits,
            last_error_code: null,
            last_executed_at: at,
            retry_after: null,
          }, { transaction });
        }
        await usage.update({
          request_count: usage.request_count + 1,
          credits_reserved: usage.credits_reserved + estimatedCredits,
        }, { transaction });
        return { allowed: true, attemptCount: queryRow.attempt_count };
      });
    },

    async finishQuery({ provider, query, resultCount, credits, at }) {
      return sequelize.transaction(async (transaction) => {
        const usage = await getUsageRow(provider, at, transaction);
        const row = await DiscoverySearchQuery.findOne({
          where: { provider, query_hash: query.queryHash }, transaction, lock: transaction.LOCK.UPDATE,
        });
        if (!row || row.status !== 'running') return;
        const reserved = row.reservation_credits;
        const actual = asCount(credits);
        await usage.update({
          credits_reserved: Math.max(0, usage.credits_reserved - reserved),
          credits_used: usage.credits_used + actual,
        }, { transaction });
        await row.update({
          status: 'succeeded',
          result_count: asCount(resultCount),
          credits_consumed: actual,
          reservation_credits: 0,
          last_error_code: null,
          retry_after: null,
        }, { transaction });
      });
    },

    async failQuery({ provider, query, code, credits, retryAfter, at }) {
      return sequelize.transaction(async (transaction) => {
        const usage = await getUsageRow(provider, at, transaction);
        const row = await DiscoverySearchQuery.findOne({
          where: { provider, query_hash: query.queryHash }, transaction, lock: transaction.LOCK.UPDATE,
        });
        if (!row) return;
        const reserved = row.reservation_credits;
        if (reserved > 0) {
          const actual = asCount(credits);
          await usage.update({
            credits_reserved: Math.max(0, usage.credits_reserved - reserved),
            credits_used: usage.credits_used + actual,
          }, { transaction });
          await row.update({ credits_consumed: actual, reservation_credits: 0 }, { transaction });
        }
        await row.update({
          status: 'failed',
          last_error_code: String(code || 'SEARCH_PROVIDER_FAILED').slice(0, 64),
          retry_after: retryAfter,
        }, { transaction });
      });
    },

    async recoverStaleQueries(at) {
      const staleBefore = new Date(at.getTime() - 2 * 60 * 1000);
      const stale = await DiscoverySearchQuery.findAll({
        where: { status: 'running', last_executed_at: { [Op.lt]: staleBefore } },
        limit: 100,
      });
      for (const row of stale) {
        await this.failQuery({
          provider: row.provider,
          query: { queryHash: row.query_hash },
          code: 'SEARCH_INTERRUPTED',
          credits: row.reservation_credits,
          retryAfter: new Date(at.getTime() + 5 * 60 * 1000),
          at,
        });
      }
      return stale.length;
    },

    async saveTavilyResult({ result, queryHash, cohortHash, queryKind, at }) {
      const resultUrl = result?.url;
      const title = typeof result?.title === 'string' ? result.title.trim().slice(0, 500) : '';
      if (!resultUrl || resultUrl.length > 2048 || !title) return false;
      let parsedUrl;
      try {
        parsedUrl = new URL(resultUrl);
      } catch {
        return false;
      }
      if (isBlockedHost(parsedUrl.hostname) || parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) return false;
      const urlHash = hashUrl(resultUrl);
      let publishedAt = null;
      if (result.publishedAt) {
        const parsed = new Date(result.publishedAt);
        if (!Number.isNaN(parsed.getTime())) publishedAt = parsed;
      }
      const values = {
        provider: 'tavily',
        url_hash: urlHash,
        result_url: resultUrl,
        title,
        source_host: result.sourceHost,
        result_type: classifySearchResult(result, queryKind),
        query_hash: queryHash,
        provider_rank: Number.isSafeInteger(result.rank) ? result.rank : null,
        relevance_score: typeof result.score === 'number' && Number.isFinite(result.score) ? Math.max(0, Math.min(1, result.score)) : null,
        published_at: publishedAt,
        last_seen_at: at,
      };
      const [row, created] = await DiscoverySearchResult.findOrCreate({
        where: { provider: 'tavily', url_hash: urlHash },
        defaults: { ...values, first_seen_at: at },
      });
      if (!created) await row.update(values);
      const normalizedCohortHash = typeof cohortHash === 'string' && /^[a-f\d]{64}$/i.test(cohortHash)
        ? cohortHash.toLowerCase()
        : DISCOVERY_QUERY_COHORT_NONE;
      const [association] = await DiscoverySearchResultQuery.findOrCreate({
        where: {
          search_result_id: row.id,
          provider: 'tavily',
          query_hash: queryHash,
          cohort_hash: normalizedCohortHash,
          query_kind: queryKind,
        },
        defaults: {
          search_result_id: row.id,
          provider: 'tavily',
          query_hash: queryHash,
          cohort_hash: normalizedCohortHash,
          query_kind: queryKind,
          first_seen_at: at,
          last_seen_at: at,
        },
      });
      if (!association.last_seen_at || new Date(association.last_seen_at).getTime() < at.getTime()) {
        await association.update({ last_seen_at: at });
      }
      return created;
    },

    async getStatus(at) {
      const [usage, savedResults, totalQueries, latestQuery, ingestionStatus] = await Promise.all([
        DiscoveryProviderUsage.findAll({ where: { usage_month: usageMonth(at) } }),
        DiscoverySearchResult.count(),
        DiscoverySearchQuery.count(),
        DiscoverySearchQuery.findOne({ order: [['last_executed_at', 'DESC']], attributes: ['provider', 'status', 'last_executed_at', 'last_error_code'] }),
        DiscoverySearchResult.findAll({
          attributes: ['ingestion_status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
          group: ['ingestion_status'],
          raw: true,
        }),
      ]);
      return { usage, savedResults, totalQueries, latestQuery, ingestionStatus };
    },
  };
}

module.exports = { createProviderQueryRepository, externalRemaining, usageMonth };
