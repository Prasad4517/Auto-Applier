'use strict';

const googleMailSettings = require('./google-mail-settings');

function booleanSetting(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} must be true or false.`);
}

function integerSetting(name, fallback, min, max) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

const enabled = booleanSetting('AUTO_APPLICATIONS_ENABLED');
const settings = Object.freeze({
  enabled,
  workerPollMs: integerSetting('AUTO_APPLICATION_WORKER_POLL_MS', 15000, 1000, 300000),
  usersPerCycle: integerSetting('AUTO_APPLICATION_USERS_PER_CYCLE', 50, 1, 500),
  jobsPerUserCycle: integerSetting('AUTO_APPLICATION_JOBS_PER_USER_CYCLE', 100, 1, 1000),
  minMatchScore: integerSetting('AUTO_APPLICATION_MIN_MATCH_SCORE', 70, 35, 100),
  maxAttempts: integerSetting('AUTO_APPLICATION_MAX_SEND_ATTEMPTS', 5, 1, 10),
  leaseMs: integerSetting('AUTO_APPLICATION_SEND_LEASE_MS', 120000, 10000, 900000),
  maxAttachmentBytes: integerSetting('AUTO_APPLICATION_MAX_ATTACHMENT_BYTES', 15 * 1024 * 1024, 1024, 18 * 1024 * 1024),
  freshHours: integerSetting('AUTO_APPLICATION_MAX_JOB_AGE_HOURS', 48, 1, 168),
});

if (enabled && (!googleMailSettings.enabled || !googleMailSettings.configured)) {
  throw new Error('AUTO_APPLICATIONS_ENABLED=true requires configured Gmail OAuth.');
}

module.exports = settings;
