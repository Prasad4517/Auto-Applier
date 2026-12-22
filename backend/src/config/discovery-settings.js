'use strict';

require('./database-settings');
const { resolveBraveSearchApiKey } = require('./brave-api-key');
const { resolveTavilySearchApiKey } = require('./tavily-api-key');
const {
  DISCOVERY_ADMIN_EMAIL,
  DISCOVERY_AUTO_RUN_INTERVAL_MS,
  DISCOVERY_ENABLED,
  DISCOVERY_PROVIDER_SEARCH_INTERVAL_MS,
  DISCOVERY_SOURCE_POLL_INTERVAL_MS,
  DEFAULT_SOURCE_RETENTION_DAYS,
  JOOBLE_COUNTRY_CODES,
  MAX_SOURCE_REQUESTS_PER_RUN,
  MAX_SOURCE_RESULTS_PER_RUN,
  MAX_TAVILY_EXTRACT_RESULTS_PER_RUN,
  RESTRICTED_SOURCE_HOSTS,
} = require('../constants/discovery-constants');

function joobleApiKeys() {
  return Object.freeze(Object.fromEntries(JOOBLE_COUNTRY_CODES.map((code) => [code, process.env[`JOOBLE_API_KEY_${code}`] || ''])));
}

function integerSetting(name, fallback, minimum, maximum) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

function booleanSetting(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} must be true or false.`);
}

function enumSetting(name, fallback, allowed) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!allowed.includes(raw)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`);
  return raw;
}

function sourceHostsSetting() {
  const entries = (process.env.DISCOVERY_ALLOWED_SOURCE_HOSTS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, ''))
    .filter(Boolean);
  const hostPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (entries.some((host) => !hostPattern.test(host))) {
    throw new Error('DISCOVERY_ALLOWED_SOURCE_HOSTS must be a comma-separated list of public hostnames without schemes or paths.');
  }
  return Object.freeze([...new Set(entries)]);
}

module.exports = Object.freeze({
  braveSearchApiKey: resolveBraveSearchApiKey(),
  tavilyApiKey: resolveTavilySearchApiKey(),
  enabled: DISCOVERY_ENABLED,
  providerSearchEnabled: booleanSetting('DISCOVERY_PROVIDER_SEARCH_ENABLED'),
  tavilyExtractEnabled: booleanSetting('TAVILY_EXTRACT_ENABLED'),
  joobleApiKeys: joobleApiKeys(),
  joobleApiKeyConfigured: JOOBLE_COUNTRY_CODES.some((code) => Boolean(process.env[`JOOBLE_API_KEY_${code}`])),
  emailNotificationsEnabled: booleanSetting('DISCOVERY_EMAIL_NOTIFICATIONS_ENABLED'),
  storageRightsConfirmed: booleanSetting('BRAVE_STORAGE_RIGHTS_CONFIRMED'),
  allowedSourceHosts: sourceHostsSetting(),
  adminEmail: DISCOVERY_ADMIN_EMAIL.trim().toLowerCase(),
  searchUrl: 'https://api.search.brave.com/res/v1/web/search',
  resultsPerPage: integerSetting('BRAVE_RESULTS_PER_PAGE', 20, 1, 20),
  maxPagesPerQuery: integerSetting('BRAVE_MAX_PAGES', 2, 1, 10),
  maxQueriesPerRun: integerSetting('DISCOVERY_MAX_QUERIES_PER_RUN', 10, 2, 50),
  maxRequestsPerRun: integerSetting('DISCOVERY_MAX_REQUESTS_PER_RUN', 20, 1, 100),
  dailyRequestLimit: integerSetting('BRAVE_DAILY_REQUEST_LIMIT', 100, 1, 10000),
  tavilyMonthlyCreditLimit: integerSetting('TAVILY_MONTHLY_CREDIT_LIMIT', 0, 0, 1000000),
  tavilyMonthlyRequestLimit: integerSetting('TAVILY_MONTHLY_REQUEST_LIMIT', 100, 0, 1000000),
  tavilyExtractMonthlyRequestLimit: integerSetting('TAVILY_EXTRACT_MONTHLY_REQUEST_LIMIT', 0, 0, 1000000),
  tavilyExtractMonthlyCreditLimit: integerSetting('TAVILY_EXTRACT_MONTHLY_CREDIT_LIMIT', 0, 0, 1000000),
  tavilyExtractResultsPerRun: integerSetting('TAVILY_EXTRACT_RESULTS_PER_RUN', MAX_TAVILY_EXTRACT_RESULTS_PER_RUN, 1, MAX_TAVILY_EXTRACT_RESULTS_PER_RUN),
  tavilyExtractDepth: enumSetting('TAVILY_EXTRACT_DEPTH', 'basic', ['basic', 'advanced']),
  tavilyCreditSafetyReserve: integerSetting('TAVILY_CREDIT_SAFETY_RESERVE', 10, 0, 100000),
  tavilySearchDepth: enumSetting('TAVILY_SEARCH_DEPTH', 'basic', ['basic', 'advanced']),
  tavilyResultsPerQuery: integerSetting('TAVILY_RESULTS_PER_QUERY', 10, 1, 20),
  tavilyMaxAgeHours: integerSetting('TAVILY_MAX_AGE_HOURS', 48, 1, 720),
  braveTransientMonthlyRequestLimit: integerSetting('BRAVE_TRANSIENT_MONTHLY_REQUEST_LIMIT', 0, 0, 1000000),
  queryRepeatAfterHours: integerSetting('DISCOVERY_QUERY_REPEAT_AFTER_HOURS', 24, 1, 720),
  maxProviderQueriesPerRun: integerSetting('DISCOVERY_PROVIDER_MAX_QUERIES_PER_RUN', 10, 1, 50),
  maxBoardCandidatesPerRun: integerSetting('DISCOVERY_MAX_BOARD_CANDIDATES_PER_RUN', 10, 1, 50),
  providerSearchIntervalMs: DISCOVERY_PROVIDER_SEARCH_INTERVAL_MS,
  maxPagesToExtractPerRun: integerSetting('DISCOVERY_MAX_PAGES_TO_EXTRACT_PER_RUN', 20, 1, 100),
  staleAfterDays: integerSetting('DISCOVERY_STALE_AFTER_DAYS', 30, 1, 365),
  freshHours: integerSetting('DISCOVERY_FRESH_HOURS', 48, 1, 720),
  recentDays: integerSetting('DISCOVERY_RECENT_DAYS', 7, 1, 90),
  searchResultRetentionDays: integerSetting('DISCOVERY_SEARCH_RESULT_RETENTION_DAYS', DEFAULT_SOURCE_RETENTION_DAYS, 1, 3650),
  intervalMs: DISCOVERY_AUTO_RUN_INTERVAL_MS,
  sourcePollIntervalMs: DISCOVERY_SOURCE_POLL_INTERVAL_MS,
  requestTimeoutMs: integerSetting('DISCOVERY_REQUEST_TIMEOUT_MS', 15000, 1000, 60000),
  maxPageBytes: integerSetting('DISCOVERY_MAX_PAGE_BYTES', 2 * 1024 * 1024, 65536, 10 * 1024 * 1024),
  maxPageTextCharacters: integerSetting('DISCOVERY_MAX_PAGE_TEXT_CHARS', 100000, 1000, 250000),
  maxSourceRequestsPerRun: integerSetting('DISCOVERY_SOURCE_MAX_REQUESTS_PER_RUN', MAX_SOURCE_REQUESTS_PER_RUN, 1, MAX_SOURCE_REQUESTS_PER_RUN),
  maxSourceResultsPerRun: integerSetting('DISCOVERY_SOURCE_MAX_RESULTS_PER_RUN', 100, 1, MAX_SOURCE_RESULTS_PER_RUN),
  defaultSourceRetentionDays: integerSetting('DISCOVERY_SOURCE_RETENTION_DAYS', DEFAULT_SOURCE_RETENTION_DAYS, 1, 3650),
  blockedHosts: RESTRICTED_SOURCE_HOSTS,
});
