'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const discoveryService = require('./discovery-service');
const multiSourceService = require('./multi-source-service');
const providerQueryService = require('./provider-query-service');

let manualRunPromise = null;

async function status(request, response, next) {
  try {
    const data = await discoveryService.getDiscoveryStatus();
    data.sources = await multiSourceService.getSourceSummary();
    data.providerSearch = await providerQueryService.getProviderSearchStatus();
    data.canRunRegisteredSources = settings.enabled && data.sources.enabled > 0;
    data.canRunBrave = discoveryService.bravePersistenceConfigured();
    data.canRunTavily = providerQueryService.canRunTavilySearch();
    data.isAdmin = Boolean(settings.adminEmail && request.auth.user.email.toLowerCase() === settings.adminEmail);
    return response.status(200).json({ data });
  } catch (error) {
    return next(error);
  }
}

async function run(request, response, next) {
  if (!settings.adminEmail || request.auth.user.email.toLowerCase() !== settings.adminEmail) {
    return next(new AppError(403, 'DISCOVERY_ADMIN_REQUIRED', 'Only the configured discovery administrator can start a job discovery run.'));
  }
  if (manualRunPromise) {
    return next(new AppError(409, 'DISCOVERY_ALREADY_RUNNING', 'A discovery run is already in progress.'));
  }
  try {
    if (!settings.enabled) {
      throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Configure backend/.env before starting a source scan.');
    }
    const sourceSummary = await multiSourceService.getSourceSummary();
    const canRunBrave = discoveryService.bravePersistenceConfigured();
    const canRunTavily = providerQueryService.canRunTavilySearch();
    if (sourceSummary.enabled === 0 && !canRunBrave && !canRunTavily) {
      throw new AppError(503, 'DISCOVERY_NO_APPROVED_SOURCES', 'Enable a reviewed source, configure Tavily with an explicit search budget, or configure approved Brave persistence rights before starting discovery.');
    }
    const scheduledRun = new Promise((resolve) => setImmediate(resolve)).then(async () => {
      if (sourceSummary.enabled > 0) {
        try {
          await multiSourceService.runRegisteredSources({ runType: 'manual' });
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
          console.error('Manual registered-source scan failed:', code);
        }
      }
      if (canRunBrave) {
        try {
          await discoveryService.runDiscovery('manual');
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
          console.error('Manual Brave discovery run failed:', code);
        }
      }
      if (canRunTavily) {
        try {
          const result = await providerQueryService.runProviderSearch({ provider: 'tavily' });
          console.info('[discovery] Tavily query engine completed:', result.status, result.queriesAttempted, result.resultsSaved);
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_PROVIDER_SEARCH_FAILED';
          if (code !== 'DISCOVERY_PROVIDER_SEARCH_RUNNING') console.error('[discovery] Tavily query engine failed:', code);
        }
      }
    });
    manualRunPromise = scheduledRun.finally(() => { manualRunPromise = null; });
    return response.status(202).json({ data: { accepted: true, message: 'Discovery run queued.' } });
  } catch (error) {
    return next(error);
  }
}

async function previewBrave(request, response, next) {
  if (!settings.adminEmail || request.auth.user.email.toLowerCase() !== settings.adminEmail) {
    return next(new AppError(403, 'DISCOVERY_ADMIN_REQUIRED', 'Only the configured discovery administrator can preview provider search results.'));
  }
  try {
    const data = await providerQueryService.runProviderSearch({ provider: 'brave', transientResults: true, queryLimit: 1 });
    return response.status(200).json({ data });
  } catch (error) {
    return next(error);
  }
}

function waitForManualDiscoveryRun() {
  return manualRunPromise || Promise.resolve();
}

module.exports = { previewBrave, run, status, waitForManualDiscoveryRun };
