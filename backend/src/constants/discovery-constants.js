'use strict';

const DISCOVERY_SOURCE_TYPES = Object.freeze([
  'greenhouse',
  'lever',
  'ashby',
  'rss',
  'jooble',
  'hacker_news',
]);

const ATS_SOURCE_TYPES = Object.freeze(['greenhouse', 'lever', 'ashby']);
const AUTHORIZED_FEED_SOURCE_TYPES = Object.freeze(['rss', 'jooble', 'hacker_news']);
const SEARCH_RESULT_TYPES = Object.freeze(['job_posting', 'career_page', 'ats_board', 'unknown']);
const SEARCH_RESULT_INGESTION_STATUSES = Object.freeze(['pending', 'running', 'succeeded', 'ignored', 'failed']);
const JOB_OBSERVATION_KINDS = Object.freeze(['registered_source', 'tavily_search', 'user_submission']);

const MAX_SOURCE_REQUESTS_PER_RUN = 20;
const MAX_SOURCE_RESULTS_PER_RUN = 500;
const DEFAULT_SOURCE_RETENTION_DAYS = 90;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_FEED_ITEMS = 500;
const MAX_TAVILY_EXTRACT_URLS = 5;
const MAX_TAVILY_EXTRACT_RESULTS_PER_RUN = 20;
const MAX_IMPORTED_POST_CHARACTERS = 100000;
// Set false to stop the scheduler and all discovery run paths; restart the backend after changing it.
const DISCOVERY_ENABLED = true;
// Sole account allowed to administer discovery and start manual runs.
const DISCOVERY_ADMIN_EMAIL = 'prasadwaghmare38@gmail.com';
// Profile used to generate role and skill searches and receive discovery matches.
const DISCOVERY_TARGET_PROFILE_EMAIL = 'prasadwaghamare2002@gmail.com';
const DISCOVERY_AUTO_RUN_INTERVAL_MS = 3 * 60 * 60 * 1000;
const DISCOVERY_PROVIDER_SEARCH_INTERVAL_MS = 3 * 60 * 60 * 1000;
const DISCOVERY_SOURCE_POLL_INTERVAL_MS = 60 * 1000;
const DISCOVERY_SCHEDULER_INITIAL_DELAY_MS = 30 * 1000;
// Testing default: allow the admin to start another run as soon as the current run finishes.
// Set this to a positive duration to re-enable manual-run throttling.
const DISCOVERY_MANUAL_RUN_COOLDOWN_MS = 0;
const DISCOVERY_MANUAL_RUN_RATE_LIMIT = 1;
const DISCOVERY_PREVIEW_RATE_WINDOW_MS = 60 * 60 * 1000;
const DISCOVERY_PREVIEW_RATE_LIMIT = 2;
const JOOBLE_COUNTRY_CODES = Object.freeze(['US', 'IN', 'GB', 'DE', 'CA', 'AU']);
const USER_IMPORT_RATE_WINDOW_MS = 15 * 60 * 1000;
const USER_IMPORT_RATE_LIMIT = 5;

const RESTRICTED_SOURCE_HOSTS = Object.freeze(['linkedin.com', 'indeed.com', 'naukri.com']);
const EMAIL_INTENT_QUERY_TEMPLATES = Object.freeze([
  '"send your resume to"',
  '"email your CV"',
  '"share your updated resume"',
  '"apply by sending your resume"',
  '"interested candidates can mail"',
  '"send your resume to" "[at]" "[dot]"',
  '"email your CV" "at" "dot" recruiter hiring',
  '"apply by email" hiring job India',
  '"resume" "mailto:" hiring India',
]);

module.exports = Object.freeze({
  ATS_SOURCE_TYPES,
  AUTHORIZED_FEED_SOURCE_TYPES,
  DISCOVERY_AUTO_RUN_INTERVAL_MS,
  DISCOVERY_ADMIN_EMAIL,
  DISCOVERY_ENABLED,
  DISCOVERY_MANUAL_RUN_COOLDOWN_MS,
  DISCOVERY_MANUAL_RUN_RATE_LIMIT,
  DISCOVERY_PREVIEW_RATE_LIMIT,
  DISCOVERY_PREVIEW_RATE_WINDOW_MS,
  DISCOVERY_PROVIDER_SEARCH_INTERVAL_MS,
  DISCOVERY_SCHEDULER_INITIAL_DELAY_MS,
  DISCOVERY_SOURCE_POLL_INTERVAL_MS,
  DISCOVERY_TARGET_PROFILE_EMAIL,
  DEFAULT_SOURCE_RETENTION_DAYS,
  DISCOVERY_SOURCE_TYPES,
  EMAIL_INTENT_QUERY_TEMPLATES,
  JOB_OBSERVATION_KINDS,
  JOOBLE_COUNTRY_CODES,
  MAX_FEED_BYTES,
  MAX_FEED_ITEMS,
  MAX_IMPORTED_POST_CHARACTERS,
  MAX_SOURCE_REQUESTS_PER_RUN,
  MAX_SOURCE_RESULTS_PER_RUN,
  MAX_TAVILY_EXTRACT_RESULTS_PER_RUN,
  MAX_TAVILY_EXTRACT_URLS,
  RESTRICTED_SOURCE_HOSTS,
  SEARCH_RESULT_INGESTION_STATUSES,
  SEARCH_RESULT_TYPES,
  USER_IMPORT_RATE_LIMIT,
  USER_IMPORT_RATE_WINDOW_MS,
});
