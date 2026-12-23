'use strict';

const { randomUUID } = require('node:crypto');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const discoveryService = require('./discovery-service');
const multiSourceService = require('./multi-source-service');
const providerQueryService = require('./provider-query-service');
const { DISCOVERY_MANUAL_RUN_COOLDOWN_MS } = require('../../constants/discovery-constants');

let manualRunPromise = null;

async function status(request, response, next) {
  try {
    const data = await discoveryService.getDiscoveryStatus();
    data.sources = await multiSourceService.getSourceSummary();
    data.providerSearch = await providerQueryService.getProviderSearchStatus();
    data.canRunRegisteredSources = settings.enabled && data.sources.enabled > 0;
    data.canRunBrave = discoveryService.bravePersistenceConfigured();
    data.canRunTavily = providerQueryService.canRunTavilySearch();
    data.canRunTavilyExtract = providerQueryService.canRunTavilyExtract();
    data.isAdmin = Boolean(settings.adminEmail && request.auth.user.email.toLowerCase() === settings.adminEmail);
    data.manualRunInProgress = Boolean(manualRunPromise);
    data.runCadence = {
      manualCooldownMs: DISCOVERY_MANUAL_RUN_COOLDOWN_MS,
      automaticRunIntervalMs: settings.intervalMs,
      providerSearchIntervalMs: settings.providerSearchIntervalMs,
      sourcePollIntervalMs: settings.sourcePollIntervalMs,
    };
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
    console.warn('[discovery][manual] Run request rejected because another manual run is active.');
    return next(new AppError(409, 'DISCOVERY_ALREADY_RUNNING', 'A discovery run is already in progress.'));
  }
  try {
    if (!settings.enabled) {
      console.warn('[discovery][manual] Run request rejected because discovery is disabled.');
      throw new AppError(503, 'DISCOVERY_DISABLED', 'Discovery is disabled. Set DISCOVERY_ENABLED=true in backend/src/constants/discovery-constants.js and restart the backend.');
    }
    const targetProfiles = await discoveryService.loadDiscoveryProfiles();
    if (targetProfiles.length === 0) {
      console.warn('[discovery][manual] Run request rejected because the configured target user has no active verified profile.');
      throw new AppError(409, 'DISCOVERY_TARGET_PROFILE_NOT_FOUND', 'The configured discovery user must have an active, verified profile before personalized discovery can run.');
    }
    const sourceSummary = await multiSourceService.getSourceSummary();
    const canRunBrave = discoveryService.bravePersistenceConfigured();
    const canRunTavily = providerQueryService.canRunTavilySearch();
    const canRunTavilyExtract = providerQueryService.canRunTavilyExtract();
    if (sourceSummary.enabled === 0 && !canRunBrave && !canRunTavily && !canRunTavilyExtract) {
      console.warn('[discovery][manual] Run request rejected because no discovery path is ready.');
      throw new AppError(503, 'DISCOVERY_NO_APPROVED_SOURCES', 'Enable a reviewed source, configure Tavily with an explicit search budget, or configure approved Brave persistence rights before starting discovery.');
    }
    const runId = randomUUID();
    const startedAt = Date.now();
    const stageResults = {};
    console.info('[discovery][manual] Run queued.', {
      runId,
      targetProfiles: targetProfiles.length,
      registeredSources: sourceSummary.enabled,
      braveEnabled: canRunBrave,
      tavilySearchEnabled: canRunTavily,
      tavilyExtractionEnabled: canRunTavilyExtract,
      cooldownMs: DISCOVERY_MANUAL_RUN_COOLDOWN_MS,
    });
    const scheduledRun = new Promise((resolve) => setImmediate(resolve)).then(async () => {
      console.info('[discovery][manual] Run started.', { runId });
      if (sourceSummary.enabled > 0) {
        console.info('[discovery][manual] Registered-source stage started.', { runId, enabledSources: sourceSummary.enabled });
        try {
          const result = await multiSourceService.runRegisteredSources({ runType: 'manual' });
          const sourceRuns = Array.isArray(result.sourceRuns) ? result.sourceRuns : [];
          stageResults.registeredSources = result.status || 'unknown';
          console.info('[discovery][manual] Registered-source stage completed.', {
            runId,
            status: result.status || 'unknown',
            sourcesRun: sourceRuns.length,
            sourcesSucceeded: sourceRuns.filter((sourceRun) => sourceRun?.status === 'succeeded').length,
            sourcesFailed: sourceRuns.filter((sourceRun) => sourceRun?.status === 'failed').length,
            jobsSaved: sourceRuns.reduce((total, sourceRun) => total + (Number.isSafeInteger(sourceRun?.jobsSaved) ? sourceRun.jobsSaved : 0), 0),
          });
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
          stageResults.registeredSources = 'failed';
          console.error('[discovery][manual] Registered-source stage failed.', { runId, code });
        }
      } else {
        stageResults.registeredSources = 'skipped';
        console.info('[discovery][manual] Registered-source stage skipped.', { runId, reason: 'NO_ENABLED_APPROVED_SOURCES' });
      }
      if (canRunBrave) {
        console.info('[discovery][manual] Brave stage started.', { runId });
        try {
          const result = await discoveryService.runDiscovery('manual');
          stageResults.brave = result.status || 'unknown';
          console.info('[discovery][manual] Brave stage completed.', {
            runId,
            status: result.status || 'unknown',
            apiRequests: result.api_requests || 0,
            jobsSaved: result.jobs_saved || 0,
            drivesSaved: result.drives_saved || 0,
            pagesProcessed: result.pages_processed || 0,
          });
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
          stageResults.brave = 'failed';
          console.error('[discovery][manual] Brave stage failed.', { runId, code });
        }
      } else {
        stageResults.brave = 'skipped';
        console.info('[discovery][manual] Brave stage skipped.', { runId, reason: 'BRAVE_PERSISTENCE_NOT_CONFIGURED' });
      }
      if (canRunTavily) {
        console.info('[discovery][manual] Tavily search stage started.', { runId });
        try {
          const result = await providerQueryService.runProviderSearch({ provider: 'tavily', runType: 'manual' });
          stageResults.tavilySearch = result.status || 'unknown';
          console.info('[discovery][manual] Tavily search stage completed.', {
            runId,
            status: result.status || 'unknown',
            queriesPlanned: result.queriesPlanned || 0,
            queriesAttempted: result.queriesAttempted || 0,
            resultsSeen: result.resultsSeen || 0,
            resultsSaved: result.resultsSaved || 0,
            failures: result.failures || 0,
            stopCode: result.stopCode || null,
          });
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_PROVIDER_SEARCH_FAILED';
          stageResults.tavilySearch = 'failed';
          if (code !== 'DISCOVERY_PROVIDER_SEARCH_RUNNING') console.error('[discovery][manual] Tavily search stage failed.', { runId, code });
        }
      } else {
        stageResults.tavilySearch = 'skipped';
        console.info('[discovery][manual] Tavily search stage skipped.', { runId, reason: 'TAVILY_SEARCH_NOT_CONFIGURED' });
      }
      if (canRunTavilyExtract) {
        console.info('[discovery][manual] Tavily ingestion stage started.', { runId });
        try {
          const result = await providerQueryService.runPendingTavilyIngestion({ runType: 'manual' });
          stageResults.tavilyIngestion = result.status || 'unknown';
          console.info('[discovery][manual] Tavily ingestion stage completed.', {
            runId,
            status: result.status || 'unknown',
            requests: result.requests || 0,
            resultsProcessed: result.resultsProcessed || 0,
            jobsSaved: result.jobsSaved || 0,
            failures: result.failures || 0,
            code: result.code || null,
          });
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'TAVILY_INGESTION_FAILED';
          stageResults.tavilyIngestion = 'failed';
          if (code !== 'DISCOVERY_PROVIDER_SEARCH_RUNNING') console.error('[discovery][manual] Tavily ingestion stage failed.', { runId, code });
        }
      } else {
        stageResults.tavilyIngestion = 'skipped';
        console.info('[discovery][manual] Tavily ingestion stage skipped.', { runId, reason: 'TAVILY_EXTRACTION_NOT_CONFIGURED' });
      }
      console.info('[discovery][manual] Run completed.', { runId, durationMs: Date.now() - startedAt, stages: stageResults });
    }).catch((error) => {
      const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
      console.error('[discovery][manual] Run terminated unexpectedly.', { runId, code, durationMs: Date.now() - startedAt, stages: stageResults });
    });
    manualRunPromise = scheduledRun.finally(() => {
      console.info('[discovery][manual] Run lock released.', { runId });
      manualRunPromise = null;
    });
    return response.status(202).json({ data: { accepted: true, runId, message: 'Discovery run queued.' } });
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
