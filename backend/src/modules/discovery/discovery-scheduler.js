'use strict';

const settings = require('../../config/discovery-settings');
const aiSettings = require('../../config/discovery-ai-settings');
const { runDiscovery } = require('./discovery-service');

function startDiscoveryScheduler() {
  if (!settings.enabled || !settings.braveSearchApiKey || !settings.storageRightsConfirmed || settings.allowedSourceHosts.length === 0 || !aiSettings.openAiApiKey) {
    return async () => {};
  }

  let stopped = false;
  let timer = null;
  let activeRun = null;
  const run = async () => {
    if (stopped || activeRun) return activeRun;
    activeRun = (async () => {
      try {
        const result = await runDiscovery('scheduled');
        console.info('Scheduled discovery finished:', result.status, result.api_requests, result.jobs_saved, result.drives_saved);
      } catch (error) {
        const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
        if (code !== 'DISCOVERY_ALREADY_RUNNING') console.error('Scheduled discovery failed:', code);
      } finally {
        activeRun = null;
      }
    })();
    return activeRun;
  };

  const firstRun = setTimeout(run, 30_000);
  timer = setInterval(run, settings.intervalMs);
  firstRun.unref?.();
  timer.unref?.();

  return async () => {
    stopped = true;
    clearTimeout(firstRun);
    if (timer) clearInterval(timer);
    if (activeRun) await activeRun;
  };
}

module.exports = { startDiscoveryScheduler };
