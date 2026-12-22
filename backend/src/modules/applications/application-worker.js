'use strict';

const settings = require('../../config/application-settings');
const applicationService = require('./application-service-instance');

function startApplicationWorker() {
  if (!settings.enabled) return async () => {};
  let stopped = false;
  let activeRun = null;
  const run = async () => {
    if (stopped || activeRun) return activeRun;
    activeRun = (async () => {
      try {
        const recovered = await applicationService.recoverExpiredLeases();
        const reconciled = await applicationService.reconcileConsentedUsers();
        let sent = 0;
        let failed = 0;
        let retrying = 0;
        let unknown = 0;
        for (let index = 0; index < 50; index += 1) {
          const result = await applicationService.processOne();
          if (result.state === 'idle' || result.state === 'disabled') break;
          if (result.state === 'sent') sent += 1;
          if (result.state === 'failed') failed += 1;
          if (result.state === 'retry_wait') retrying += 1;
          if (result.state === 'delivery_unknown') unknown += 1;
        }
        if (recovered || reconciled.applicationsQueued || sent || failed || retrying || unknown) {
          console.info('Automatic application cycle:', JSON.stringify({ ...reconciled, sent, failed, retrying, deliveryUnknown: unknown, recoveredUnknown: recovered }));
        }
      } catch (error) {
        const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(error.code) ? error.code : 'APPLICATION_WORKER_FAILED';
        console.error(`Automatic application worker failed (${code}).`);
      }
    })().finally(() => { activeRun = null; });
    return activeRun;
  };
  const initialTimer = setTimeout(run, 5000);
  const timer = setInterval(run, settings.workerPollMs);
  initialTimer.unref?.();
  timer.unref?.();
  return async () => {
    stopped = true;
    clearTimeout(initialTimer);
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}

module.exports = { startApplicationWorker };
