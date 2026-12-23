'use strict';

const { QueryTypes, Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const { sequelize, User, UserProfile, DiscoverySource, DiscoveryRun, DiscoveryQueryMetric } = require('../../models');
const { createBraveSearchProvider } = require('./providers/brave-search-provider');
const { createTavilySearchProvider } = require('./providers/tavily-search-provider');
const { createSearchProviderRouter } = require('./search-provider-router');
const { createProviderQueryRepository, usageMonth } = require('./provider-query-repository');
const { createProviderQueryEngine } = require('./provider-query-engine');
const { createAtsBoardDiscoveryService } = require('./ats-board-discovery');
const { createSearchResultIngestionService } = require('./search-result-ingestion-service');
const { createDiscoveryRunMetrics } = require('./discovery-run-metrics');
const { DISCOVERY_TARGET_PROFILE_EMAIL } = require('../../constants/discovery-constants');

const LOCK_NAME = 'auto_applier_provider_search_v1';

async function withProviderSearchLock(task) {
  const connection = await sequelize.connectionManager.getConnection({ type: 'WRITE' });
  let locked = false;
  try {
    const result = await sequelize.query('SELECT GET_LOCK(:lockName, 0) AS acquired', {
      replacements: { lockName: LOCK_NAME },
      type: QueryTypes.SELECT,
      connection,
    });
    locked = Number(result[0]?.acquired) === 1;
    if (!locked) throw new AppError(409, 'DISCOVERY_PROVIDER_SEARCH_RUNNING', 'A provider search run is already in progress.');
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

function createDefaultRouter() {
  return createSearchProviderRouter(new Map([
    ['tavily', createTavilySearchProvider({
      apiKey: settings.tavilyApiKey,
      timeoutMs: settings.requestTimeoutMs,
    })],
    ['brave', createBraveSearchProvider({
      apiKey: settings.braveSearchApiKey,
      timeoutMs: settings.requestTimeoutMs,
      searchUrl: settings.searchUrl,
    })],
  ]));
}

function createProviderQueryService({
  router = createDefaultRouter(),
  repository = createProviderQueryRepository(),
  querySettings = settings,
  boardDiscovery = createAtsBoardDiscoveryService({ timeoutMs: querySettings.requestTimeoutMs }),
  ingestionService = createSearchResultIngestionService({ settings: querySettings }),
  runModel = DiscoveryRun,
  profileLoader = null,
  sourceModel = DiscoverySource,
  queryMetricModel = DiscoveryQueryMetric,
  runWithLock = withProviderSearchLock,
  now = () => new Date(),
} = {}) {
  const engine = createProviderQueryEngine({ router, repository, settings: querySettings, now });

  async function persistRunQueryMetrics(runId, metrics) {
    if (!runId || typeof metrics?.queryGroupSnapshot !== 'function') return;
    const groups = metrics.queryGroupSnapshot(now());
    if (groups.length === 0) return;
    const rows = groups.map((group) => ({
      run_id: runId,
      provider: metrics.snapshot(now()).provider,
      query_hash: group.queryHash,
      cohort_hash: group.cohortHash,
      query_kind: group.queryKind,
      priority_score: group.priorityScore,
      priority_adjustment: group.priorityAdjustment,
      priority_reason: group.priorityReason,
      queries_attempted: group.queries_attempted,
      results_returned: group.results_returned,
      failed_requests: group.failed_requests,
      extraction_attempts: group.extraction_attempts,
      extraction_successes: group.extraction_successes,
      verified_jobs: group.verified_jobs,
      fresh_verified_jobs: group.fresh_verified_jobs,
      email_application_jobs: group.email_application_jobs,
      duplicate_candidates: group.duplicate_candidates,
      jobs_with_duplicate_candidate: group.jobs_with_duplicate_candidate,
      rejected_results: group.rejected_results,
      evaluated_matches: group.evaluated_matches,
      relevant_matches: group.relevant_matches,
      credits_consumed: group.credits_consumed,
    }));
    await queryMetricModel.bulkCreate(rows);
    return rows.length;
  }

  async function loadSearchProfiles() {
    if (profileLoader) return profileLoader();
    const profiles = await UserProfile.findAll({
      attributes: [
        'current_job_title', 'skills', 'total_experience_months', 'preferred_roles',
        'preferred_locations', 'education', 'current_location',
      ],
      include: [{
        model: User,
        as: 'user',
        required: true,
        where: {
          status: 'active',
          email_verified_at: { [Op.not]: null },
          email: DISCOVERY_TARGET_PROFILE_EMAIL,
        },
        attributes: [],
      }],
    });
    return profiles.map((profile) => profile.get({ plain: true }));
  }

  async function runProviderSearch({ provider = 'tavily', transientResults = false, queryLimit = null, runType = 'manual' } = {}) {
    if (!querySettings.enabled) {
      throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Set DISCOVERY_ENABLED=true in backend/src/constants/discovery-constants.js and restart the backend.');
    }
    if (!querySettings.providerSearchEnabled) {
      throw new AppError(503, 'PROVIDER_SEARCH_DISABLED', 'Provider search is disabled. Enable it only after configuring provider budgets.');
    }
    if (provider === 'tavily' && !querySettings.tavilyApiKey) {
      throw new AppError(503, 'TAVILY_NOT_CONFIGURED', 'Add TAVILY_API_KEY to backend/.env to enable provider search.');
    }
    if (provider === 'brave' && !querySettings.braveSearchApiKey) {
      throw new AppError(503, 'BRAVE_NOT_CONFIGURED', 'Add BRAVE_SEARCH_API_KEY to backend/.env to enable transient previews.');
    }
    if (!['tavily', 'brave'].includes(provider)) {
      throw new AppError(400, 'INVALID_DISCOVERY_PROVIDER', 'Choose Tavily or Brave for this search operation.');
    }
    if (transientResults && provider !== 'brave') {
      throw new AppError(400, 'TRANSIENT_PREVIEW_PROVIDER_INVALID', 'Transient preview is available only for Brave.');
    }
    if (!['manual', 'scheduled'].includes(runType)) {
      throw new AppError(400, 'INVALID_DISCOVERY_RUN_TYPE', 'The discovery run type is invalid.');
    }
    const persistRun = provider === 'tavily' && !transientResults;
    const selectedLimit = transientResults
      ? Math.max(1, Math.min(Number.isSafeInteger(queryLimit) ? queryLimit : 1, 3))
      : querySettings.maxProviderQueriesPerRun;
    const runSettings = { ...querySettings, maxProviderQueriesPerRun: selectedLimit };

    return runWithLock(async () => {
      const at = now();
      await repository.recoverStaleQueries(at);
      const [profiles, companySources] = await Promise.all([
        loadSearchProfiles(),
        sourceModel.findAll({
          where: { enabled: true, permission_status: 'approved', permission_reference: { [Op.ne]: null } },
          attributes: ['company_name', 'created_at', 'permission_reference'],
          order: [['created_at', 'DESC']],
          limit: 100,
        }),
      ]);
      if (profiles.length === 0) {
        throw new AppError(409, 'DISCOVERY_TARGET_PROFILE_NOT_FOUND', 'The configured discovery user must have an active, verified profile before personalized provider search can run.');
      }
      const recentSources = companySources.map((source) => {
        const ageMs = at.getTime() - new Date(source.created_at).getTime();
        const hasPermission = typeof source.permission_reference === 'string' && Boolean(source.permission_reference.trim());
        if (!hasPermission) return null;
        return {
          company_name: source.company_name,
          is_new: ageMs >= 0 && ageMs <= 14 * 24 * 60 * 60 * 1000,
        };
      }).filter((source) => source && typeof source.company_name === 'string');
      const startedAt = now();
      const run = persistRun ? await runModel.create({
        provider: 'tavily',
        run_type: runType,
        status: 'running',
        started_at: startedAt,
      }) : null;
      const runMetrics = run
        ? createDiscoveryRunMetrics({
          provider: 'tavily',
          startedAt,
          freshHours: querySettings.freshHours,
          recentDays: querySettings.recentDays,
        })
        : null;
      if (run) console.info('[discovery][metrics] Provider run started.', { runId: run.id, provider, runType });
      try {
        const result = await createProviderQueryEngine({ router, repository, settings: runSettings, now }).run({
          provider,
          profiles,
          companySources: recentSources,
          transientResults,
        });
        if (runMetrics) {
          runMetrics.recordApiRequests(result.queriesAttempted || 0);
          runMetrics.recordQueryExecuted(result.queriesAttempted || 0);
          runMetrics.recordResultsReturned(result.resultsSeen || 0);
          runMetrics.recordProviderFailure(result.failures || 0);
          runMetrics.recordCreditsConsumed(result.creditsConsumed || 0);
          for (const queryMetric of result.queryMetrics || []) {
            runMetrics.recordQueryExecution(queryMetric, {
              results: queryMetric.resultsReturned || 0,
              failures: queryMetric.failedRequests || 0,
              credits: queryMetric.creditsConsumed || 0,
            });
            if (queryMetric.failedRequests > 0) runMetrics.recordFailedRequest(queryMetric.failedRequests);
          }
        }
        if (provider === 'tavily' && !transientResults) {
          try {
            result.boardDiscovery = await boardDiscovery.discoverNewCandidates({
              limit: querySettings.maxBoardCandidatesPerRun,
            });
          } catch (error) {
            result.boardDiscovery = { status: 'failed', code: 'ATS_BOARD_CANDIDATE_PROCESSING_FAILED' };
            if (runMetrics) runMetrics.recordProviderFailure();
            if (result.status === 'succeeded') result.status = 'partial';
            console.error('[discovery] ATS board candidate processing failed:', error?.code || error?.name || 'UNKNOWN_ERROR');
          }
          if (ingestionService.enabled) {
            try {
              result.jobIngestion = await ingestionService.processPendingResults({
                limit: querySettings.tavilyExtractResultsPerRun,
                profiles,
                metrics: runMetrics,
              runId: run.id,
              });
              if (result.jobIngestion.status === 'partial' && result.status === 'succeeded') result.status = 'partial';
            } catch (error) {
              result.jobIngestion = { status: 'failed', code: error?.code || 'SEARCH_RESULT_INGESTION_FAILED' };
              if (runMetrics) runMetrics.recordProviderFailure();
              if (result.status === 'succeeded') result.status = 'partial';
              console.error('[discovery] Tavily result ingestion failed:', error?.code || error?.name || 'UNKNOWN_ERROR');
            }
          }
        }
        if (run && runMetrics) {
          const finishedAt = now();
          let finalStatus = result.status === 'failed' ? 'failed' : (result.status === 'partial' ? 'partial' : 'succeeded');
          let errorCode = result.stopCode || result.code || result.boardDiscovery?.code || null;
          try {
            const queryMetricRows = await persistRunQueryMetrics(run.id, runMetrics);
            result.queryMetricRows = queryMetricRows || 0;
          } catch (error) {
            finalStatus = finalStatus === 'failed' ? 'failed' : 'partial';
            errorCode = 'DISCOVERY_QUERY_METRICS_SAVE_FAILED';
            console.error('[discovery][quality] Query metrics could not be saved.', { runId: run.id, code: error?.code || 'DATABASE_ERROR' });
          }
          await run.update({
            status: finalStatus,
            error_code: errorCode,
            ...runMetrics.snapshot(finishedAt),
            finished_at: finishedAt,
          });
          result.runId = run.id;
          result.metrics = runMetrics.snapshot(finishedAt);
          console.info('[discovery][metrics] Provider run completed.', {
            runId: run.id,
            provider,
            status: finalStatus,
            ...result.metrics,
          });
        }
        return result;
      } catch (error) {
        if (run && runMetrics) {
          runMetrics.recordProviderFailure();
          const finishedAt = now();
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_PROVIDER_SEARCH_FAILED';
          await persistRunQueryMetrics(run.id, runMetrics).catch((metricError) => {
            console.error('[discovery][quality] Query metrics could not be saved for a failed run.', { runId: run.id, code: metricError?.code || 'DATABASE_ERROR' });
          });
          await run.update({
            status: 'failed',
            error_code: code,
            ...runMetrics.snapshot(finishedAt),
            finished_at: finishedAt,
          }).catch(() => {});
          console.error('[discovery][metrics] Provider run failed.', { runId: run.id, provider, code, durationMs: runMetrics.snapshot(finishedAt).duration_ms });
        }
        throw error;
      }
    });
  }

  async function runPendingTavilyIngestion({ runType = 'manual' } = {}) {
    if (!querySettings.enabled || !querySettings.providerSearchEnabled || !querySettings.tavilyApiKey || !ingestionService.enabled) {
      return { status: 'skipped', code: 'TAVILY_EXTRACT_DISABLED', requests: 0, resultsProcessed: 0, jobsSaved: 0 };
    }
    if (!['manual', 'scheduled'].includes(runType)) {
      throw new AppError(400, 'INVALID_DISCOVERY_RUN_TYPE', 'The discovery run type is invalid.');
    }
    return runWithLock(async () => {
      const startedAt = now();
      const run = await runModel.create({ provider: 'tavily', run_type: runType, status: 'running', started_at: startedAt });
      const runMetrics = createDiscoveryRunMetrics({
        provider: 'tavily',
        startedAt,
        freshHours: querySettings.freshHours,
        recentDays: querySettings.recentDays,
      });
      console.info('[discovery][metrics] Extraction run started.', { runId: run.id, provider: 'tavily', runType });
      try {
        const result = await ingestionService.processPendingResults({
          limit: querySettings.tavilyExtractResultsPerRun,
          metrics: runMetrics,
          runId: run.id,
        });
        const finishedAt = now();
        let finalStatus = result.status === 'failed' ? 'failed' : (result.status === 'partial' ? 'partial' : 'succeeded');
        let errorCode = result.code || null;
        try {
          const queryMetricRows = await persistRunQueryMetrics(run.id, runMetrics);
          result.queryMetricRows = queryMetricRows || 0;
        } catch (error) {
          finalStatus = finalStatus === 'failed' ? 'failed' : 'partial';
          errorCode = 'DISCOVERY_QUERY_METRICS_SAVE_FAILED';
          console.error('[discovery][quality] Extraction query metrics could not be saved.', { runId: run.id, code: error?.code || 'DATABASE_ERROR' });
        }
        await run.update({
          status: finalStatus,
          error_code: errorCode,
          ...runMetrics.snapshot(finishedAt),
          finished_at: finishedAt,
        });
        console.info('[discovery][metrics] Extraction run completed.', { runId: run.id, status: finalStatus, ...runMetrics.snapshot(finishedAt) });
        return { ...result, runId: run.id, metrics: runMetrics.snapshot(finishedAt) };
      } catch (error) {
        runMetrics.recordProviderFailure();
        const finishedAt = now();
        const code = typeof error?.code === 'string' ? error.code : 'TAVILY_INGESTION_FAILED';
        await persistRunQueryMetrics(run.id, runMetrics).catch((metricError) => {
          console.error('[discovery][quality] Extraction query metrics could not be saved for a failed run.', { runId: run.id, code: metricError?.code || 'DATABASE_ERROR' });
        });
        await run.update({ status: 'failed', error_code: code, ...runMetrics.snapshot(finishedAt), finished_at: finishedAt }).catch(() => {});
        console.error('[discovery][metrics] Extraction run failed.', { runId: run.id, code, durationMs: runMetrics.snapshot(finishedAt).duration_ms });
        throw error;
      }
    });
  }

  async function getStatus() {
    const data = await repository.getStatus(now());
    const usageByProvider = {};
    for (const row of data.usage) {
      usageByProvider[row.provider] = {
        requestCount: row.request_count,
        creditsUsed: row.credits_used,
        creditsReserved: row.credits_reserved,
        tavilyExtractRequests: row.extract_request_count || 0,
        tavilyExtractCreditsUsed: row.extract_credits_used || 0,
        tavilyExtractCreditsReserved: row.extract_credits_reserved || 0,
        providerReportedUsage: row.provider_reported_usage,
        providerReportedLimit: row.provider_reported_limit,
        accountReportedUsage: row.account_reported_usage,
        accountReportedLimit: row.account_reported_limit,
        usageSnapshotAt: row.usage_snapshot_at,
      };
    }
    return {
      enabled: querySettings.enabled && querySettings.providerSearchEnabled,
      configured: {
        tavily: Boolean(querySettings.tavilyApiKey),
        brave: Boolean(querySettings.braveSearchApiKey),
        jooble: Boolean(querySettings.joobleApiKeyConfigured),
      },
      policy: {
        tavilyPersistentMetadata: true,
        bravePersistentResults: false,
        sourcePageExtractionRequiresApprovedHost: true,
        tavilyMonthlyCreditBudget: querySettings.tavilyMonthlyCreditLimit,
        tavilyCreditSafetyReserve: querySettings.tavilyCreditSafetyReserve,
        tavilyMonthlyRequestBudget: querySettings.tavilyMonthlyRequestLimit,
        braveTransientMonthlyRequestBudget: querySettings.braveTransientMonthlyRequestLimit,
        tavilyExtractEnabled: querySettings.tavilyExtractEnabled,
        tavilyExtractMonthlyRequestBudget: querySettings.tavilyExtractMonthlyRequestLimit,
        tavilyExtractMonthlyCreditBudget: querySettings.tavilyExtractMonthlyCreditLimit,
      },
      usageByProvider,
      normalizedTavilyResultsSaved: data.savedResults,
      tavilyIngestionStatus: Object.fromEntries((data.ingestionStatus || []).map((row) => [row.ingestion_status, Number(row.count) || 0])),
      queryHistoryRecords: data.totalQueries,
      latestQuery: data.latestQuery ? {
        provider: data.latestQuery.provider,
        status: data.latestQuery.status,
        lastExecutedAt: data.latestQuery.last_executed_at,
        errorCode: data.latestQuery.last_error_code,
      } : null,
    };
  }

  return { getStatus, loadSearchProfiles, runPendingTavilyIngestion, runProviderSearch };
}

const providerQueryService = createProviderQueryService();

function canRunTavilySearch() {
  return settings.enabled && settings.providerSearchEnabled && Boolean(settings.tavilyApiKey)
    && settings.tavilyMonthlyRequestLimit > 0
    && settings.tavilyMonthlyCreditLimit > settings.tavilyCreditSafetyReserve;
}

function canRunTavilyExtract() {
  return settings.enabled && settings.providerSearchEnabled && settings.tavilyExtractEnabled
    && Boolean(settings.tavilyApiKey)
    && settings.tavilyExtractMonthlyRequestLimit > 0
    && settings.tavilyExtractMonthlyCreditLimit > settings.tavilyCreditSafetyReserve;
}

module.exports = {
  canRunTavilySearch,
  canRunTavilyExtract,
  createProviderQueryService,
  getProviderSearchStatus: providerQueryService.getStatus,
  loadSearchProfiles: providerQueryService.loadSearchProfiles,
  runPendingTavilyIngestion: providerQueryService.runPendingTavilyIngestion,
  runProviderSearch: providerQueryService.runProviderSearch,
  usageMonth,
};
