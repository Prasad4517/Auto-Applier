'use strict';

const path = require('node:path');
require('./database-settings');

const environment = process.env.NODE_ENV || 'development';
const storageDirectory = path.resolve(
  process.env.RESUME_STORAGE_DIR || path.resolve(__dirname, '../../storage/resumes'),
);
const malwareMode = process.env.RESUME_MALWARE_SCAN || (environment === 'production' ? 'required' : 'off');
if (!['off', 'optional', 'required'].includes(malwareMode)) {
  throw new Error('RESUME_MALWARE_SCAN must be off, optional, or required.');
}
if (environment === 'production' && malwareMode !== 'required') {
  throw new Error('RESUME_MALWARE_SCAN must be required in production.');
}

function integerSetting(name, fallback, min, max) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

module.exports = Object.freeze({
  storageDirectory,
  maxFileBytes: integerSetting('RESUME_MAX_FILE_BYTES', 10 * 1024 * 1024, 1024, 25 * 1024 * 1024),
  maxPdfPages: integerSetting('RESUME_MAX_PDF_PAGES', 25, 1, 60),
  maxTextCharacters: integerSetting('RESUME_MAX_TEXT_CHARS', 100000, 1000, 250000),
  maxDocxExpandedBytes: integerSetting('RESUME_MAX_DOCX_EXPANDED_BYTES', 50 * 1024 * 1024, 1024 * 1024, 100 * 1024 * 1024),
  maxAttempts: integerSetting('RESUME_PROCESSING_MAX_ATTEMPTS', 3, 1, 10),
  retryBaseMs: integerSetting('RESUME_RETRY_BASE_MS', 30000, 1000, 3600000),
  staleProcessingMs: integerSetting('RESUME_STALE_PROCESSING_MS', 15 * 60 * 1000, 60000, 6 * 60 * 60 * 1000),
  workerPollMs: integerSetting('RESUME_WORKER_POLL_MS', 3000, 500, 60000),
  malwareMode,
  clamScanPath: process.env.CLAMSCAN_PATH || 'clamscan',
  ocrLanguage: process.env.RESUME_OCR_LANGUAGE || 'eng',
  ocrLanguagePath: process.env.RESUME_OCR_LANGUAGE_PATH || '',
});
