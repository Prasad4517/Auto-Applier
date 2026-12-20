'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const discoveryService = require('./discovery-service');

let manualRunPromise = null;

async function status(request, response, next) {
  try {
    const data = await discoveryService.getDiscoveryStatus();
    data.isAdmin = Boolean(settings.adminEmail && request.auth.user.email.toLowerCase() === settings.adminEmail);
    return response.status(200).json({ data });
  } catch (error) {
    return next(error);
  }
}

async function run(request, response, next) {
  if (!settings.adminEmail || request.auth.user.email.toLowerCase() !== settings.adminEmail) {
    return next(new AppError(403, 'DISCOVERY_ADMIN_REQUIRED', 'Only the configured discovery administrator can start a paid search run.'));
  }
  if (manualRunPromise) {
    return next(new AppError(409, 'DISCOVERY_ALREADY_RUNNING', 'A discovery run is already in progress.'));
  }
  try {
    discoveryService.assertDiscoveryConfigured();
    const scheduledRun = new Promise((resolve) => setImmediate(resolve)).then(async () => {
      try {
        await discoveryService.runDiscovery('manual');
      } catch (error) {
        const code = typeof error?.code === 'string' ? error.code : 'DISCOVERY_RUN_FAILED';
        console.error('Manual discovery run failed:', code);
      }
    });
    manualRunPromise = scheduledRun.finally(() => { manualRunPromise = null; });
    return response.status(202).json({ data: { accepted: true, message: 'Discovery run queued.' } });
  } catch (error) {
    return next(error);
  }
}

function waitForManualDiscoveryRun() {
  return manualRunPromise || Promise.resolve();
}

module.exports = { run, status, waitForManualDiscoveryRun };
