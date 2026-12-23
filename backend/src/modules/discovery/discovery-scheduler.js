'use strict';

const settings = require('../../config/discovery-settings');
const discoveryService = require('./discovery-service');
const multiSourceService = require('./multi-source-service');
const providerQueryService = require('./provider-query-service');
const { DISCOVERY_SCHEDULER_INITIAL_DELAY_MS } = require('../../constants/discovery-constants');

function createDiscoveryScheduler({
  schedulerSettings = settings,
  baseDiscoveryService = discoveryService,
  registeredSourceService = multiSourceService,
  queryService = providerQueryService,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  setIntervalImpl = setInterval,
  clearTimeoutImpl = clearTimeout,
  clearIntervalImpl = clearInterval,
  logger = console,
} = {}) {
  return function startDiscoveryScheduler() {
    if (!schedulerSettings.enabled) {
      logger.info('[discovery] Scheduler is disabled by DISCOVERY_ENABLED.');
      return async () => {};
    }

    let stopped = false;
    let timer = null;
    let activeRun = null;
    let nextBraveRunAt = 0;
    let nextTavilyRunAt = 0;
    let nextTavilyExtractRunAt = 0;
    const run = async () => {
      if (stopped || activeRun) return activeRun;
      activeRun = (async () => {
        try {
          const result = await registeredSourceService.runRegisteredSources({ runType: 'scheduled' });
          if (result.sourceRuns?.length) {
            logger.info('Scheduled ATS discovery finished:', result.status, result.sourceRuns.length, 'sources');
          }
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
          if (code !== 'DISCOVERY_ALREADY_RUNNING' && code !== 'DISCOVERY_NO_APPROVED_SOURCES') {
            logger.error('Scheduled ATS discovery failed:', code);
          }
        }

        if (baseDiscoveryService.bravePersistenceConfigured() && now() >= nextBraveRunAt) {
          nextBraveRunAt = now() + schedulerSettings.intervalMs;
          try {
            const result = await baseDiscoveryService.runDiscovery('scheduled');
            logger.info('Scheduled Brave discovery finished:', result.status, result.api_requests, result.jobs_saved, result.drives_saved);
          } catch (error) {
            const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
            if (code !== 'DISCOVERY_ALREADY_RUNNING') logger.error('Scheduled Brave discovery failed:', code);
          }
        }

        if (queryService.canRunTavilySearch() && now() >= nextTavilyRunAt) {
          nextTavilyRunAt = now() + schedulerSettings.providerSearchIntervalMs;
          try {
            const result = await queryService.runProviderSearch({ provider: 'tavily', runType: 'scheduled' });
            logger.info('[discovery] Scheduled Tavily query engine completed:', result.status, result.queriesAttempted, result.resultsSaved);
          } catch (error) {
            const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_PROVIDER_SEARCH_FAILED';
            if (code !== 'DISCOVERY_PROVIDER_SEARCH_RUNNING') logger.error('[discovery] Scheduled Tavily query engine failed:', code);
          }
        }

        if (queryService.canRunTavilyExtract?.() && now() >= nextTavilyExtractRunAt) {
          nextTavilyExtractRunAt = now() + schedulerSettings.providerSearchIntervalMs;
          try {
            const result = await queryService.runPendingTavilyIngestion({ runType: 'scheduled' });
            if (result.resultsProcessed) logger.info('[discovery] Scheduled Tavily ingestion completed:', result.resultsProcessed, result.jobsSaved);
          } catch (error) {
            const code = typeof error?.code === 'string' ? error.code : 'TAVILY_INGESTION_FAILED';
            if (code !== 'DISCOVERY_PROVIDER_SEARCH_RUNNING') logger.error('[discovery] Scheduled Tavily ingestion failed:', code);
          }
        }
      })().finally(() => {
        activeRun = null;
      });
      return activeRun;
    };

    logger.info('[discovery] Scheduler started.', {
      firstRunDelayMs: DISCOVERY_SCHEDULER_INITIAL_DELAY_MS,
      sourcePollIntervalMs: schedulerSettings.sourcePollIntervalMs,
      registeredSourceIntervals: 'per source checkpoint',
      braveIntervalMs: schedulerSettings.intervalMs,
      providerSearchIntervalMs: schedulerSettings.providerSearchIntervalMs,
    });
    const firstRun = setTimeoutImpl(run, DISCOVERY_SCHEDULER_INITIAL_DELAY_MS);
    timer = setIntervalImpl(run, schedulerSettings.sourcePollIntervalMs);
    firstRun?.unref?.();
    timer?.unref?.();

    return async () => {
      stopped = true;
      clearTimeoutImpl(firstRun);
      if (timer !== null) clearIntervalImpl(timer);
      if (activeRun) await activeRun;
    };
  };
}

const startDiscoveryScheduler = createDiscoveryScheduler();

module.exports = { createDiscoveryScheduler, startDiscoveryScheduler };
