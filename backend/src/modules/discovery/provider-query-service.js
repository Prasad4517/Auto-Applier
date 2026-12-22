'use strict';

const { QueryTypes, Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const { sequelize, User, UserProfile, DiscoverySource } = require('../../models');
const { createBraveSearchProvider } = require('./providers/brave-search-provider');
const { createTavilySearchProvider } = require('./providers/tavily-search-provider');
const { createSearchProviderRouter } = require('./search-provider-router');
const { createProviderQueryRepository, usageMonth } = require('./provider-query-repository');
const { createProviderQueryEngine } = require('./provider-query-engine');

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
  now = () => new Date(),
} = {}) {
  const engine = createProviderQueryEngine({ router, repository, settings: querySettings, now });

  async function loadSearchProfiles() {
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
        },
        attributes: [],
      }],
    });
    return profiles.map((profile) => profile.get({ plain: true }));
  }

  async function runProviderSearch({ provider = 'tavily', transientResults = false, queryLimit = null } = {}) {
    if (!querySettings.enabled) {
      throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Configure and enable it in backend/.env.');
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
    const selectedLimit = transientResults
      ? Math.max(1, Math.min(Number.isSafeInteger(queryLimit) ? queryLimit : 1, 3))
      : querySettings.maxProviderQueriesPerRun;
    const runSettings = { ...querySettings, maxProviderQueriesPerRun: selectedLimit };

    return withProviderSearchLock(async () => {
      const at = now();
      await repository.recoverStaleQueries(at);
      const [profiles, companySources] = await Promise.all([
        loadSearchProfiles(),
        DiscoverySource.findAll({
          where: { enabled: true, permission_status: 'approved', permission_reference: { [Op.ne]: null } },
          attributes: ['company_name', 'created_at', 'permission_reference'],
          order: [['created_at', 'DESC']],
          limit: 100,
        }),
      ]);
      const recentSources = companySources.map((source) => {
        const ageMs = at.getTime() - new Date(source.created_at).getTime();
        const hasPermission = typeof source.permission_reference === 'string' && Boolean(source.permission_reference.trim());
        if (!hasPermission) return null;
        return {
          company_name: source.company_name,
          is_new: ageMs >= 0 && ageMs <= 14 * 24 * 60 * 60 * 1000,
        };
      }).filter((source) => source && typeof source.company_name === 'string');
      return createProviderQueryEngine({ router, repository, settings: runSettings, now }).run({
        provider,
        profiles,
        companySources: recentSources,
        transientResults,
      });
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
      },
      policy: {
        tavilyPersistentMetadata: true,
        bravePersistentResults: false,
        sourcePageExtractionRequiresApprovedHost: true,
        tavilyMonthlyCreditBudget: querySettings.tavilyMonthlyCreditLimit,
        tavilyCreditSafetyReserve: querySettings.tavilyCreditSafetyReserve,
        tavilyMonthlyRequestBudget: querySettings.tavilyMonthlyRequestLimit,
        braveTransientMonthlyRequestBudget: querySettings.braveTransientMonthlyRequestLimit,
      },
      usageByProvider,
      normalizedTavilyResultsSaved: data.savedResults,
      queryHistoryRecords: data.totalQueries,
      latestQuery: data.latestQuery ? {
        provider: data.latestQuery.provider,
        status: data.latestQuery.status,
        lastExecutedAt: data.latestQuery.last_executed_at,
        errorCode: data.latestQuery.last_error_code,
      } : null,
    };
  }

  return { getStatus, loadSearchProfiles, runProviderSearch };
}

const providerQueryService = createProviderQueryService();

function canRunTavilySearch() {
  return settings.enabled && settings.providerSearchEnabled && Boolean(settings.tavilyApiKey)
    && settings.tavilyMonthlyRequestLimit > 0
    && settings.tavilyMonthlyCreditLimit > settings.tavilyCreditSafetyReserve;
}

module.exports = {
  canRunTavilySearch,
  createProviderQueryService,
  getProviderSearchStatus: providerQueryService.getStatus,
  loadSearchProfiles: providerQueryService.loadSearchProfiles,
  runProviderSearch: providerQueryService.runProviderSearch,
  usageMonth,
};
