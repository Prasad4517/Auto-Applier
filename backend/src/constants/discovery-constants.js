'use strict';

const DISCOVERY_SOURCE_TYPES = Object.freeze([
  'greenhouse',
  'lever',
  'ashby',
  'rss',
  'jooble',
  'hacker_news',
]);
const DISCOVERY_PROVIDER_TYPES = Object.freeze(['tavily', 'brave', ...DISCOVERY_SOURCE_TYPES]);
const DISCOVERY_RUN_METRIC_FIELDS = Object.freeze([
  'provider',
  'source_id',
  'api_requests',
  'results_seen',
  'pages_processed',
  'jobs_saved',
  'drives_saved',
  'queries_executed',
  'results_returned',
  'unique_jobs_discovered',
  'verified_jobs',
  'fresh_jobs',
  'email_application_jobs',
  'portal_application_jobs',
  'walkin_drives',
  'duplicate_candidates',
  'rejected_results',
  'provider_failures',
  'failed_requests',
  'credits_consumed',
  'extraction_attempts',
  'extraction_successes',
  'jobs_with_duplicate_candidate',
  'evaluated_matches',
  'relevant_matches',
  'duration_ms',
]);
const DISCOVERY_QUERY_METRIC_FIELDS = Object.freeze([
  'queries_attempted',
  'results_returned',
  'failed_requests',
  'extraction_attempts',
  'extraction_successes',
  'verified_jobs',
  'fresh_verified_jobs',
  'email_application_jobs',
  'duplicate_candidates',
  'jobs_with_duplicate_candidate',
  'rejected_results',
  'evaluated_matches',
  'relevant_matches',
  'credits_consumed',
]);
const DISCOVERY_QUERY_COHORT_NONE = '0000000000000000000000000000000000000000000000000000000000000000';
const DISCOVERY_QUERY_OPTIMIZATION_MIN_RUNS = 3;
const DISCOVERY_QUERY_OPTIMIZATION_MIN_RESULTS = 20;
const DISCOVERY_QUERY_OPTIMIZATION_MAX_ADJUSTMENT = 12;
const DISCOVERY_QUERY_EXPLORATION_SHARE = 0.2;
const DISCOVERY_QUERY_CANDIDATE_POOL_MULTIPLIER = 4;
const DISCOVERY_QUERY_CANDIDATE_POOL_MAX = 200;
const DISCOVERY_HEALTH_STATUSES = Object.freeze([
  'healthy', 'degraded', 'failed', 'backoff', 'disabled', 'pending_review', 'blocked', 'not_configured', 'never_scanned',
]);
const DISCOVERY_DASHBOARD_PERIODS = Object.freeze(['today', '24h', '7d', '30d', 'custom']);
const DISCOVERY_DASHBOARD_MAX_RANGE_DAYS = 90;
const DISCOVERY_DASHBOARD_DEFAULT_PAGE_SIZE = 25;
const DISCOVERY_DASHBOARD_MAX_PAGE_SIZE = 100;
const DISCOVERY_DASHBOARD_MAX_PAGE = 10000;

const ATS_SOURCE_TYPES = Object.freeze(['greenhouse', 'lever', 'ashby']);
const AUTHORIZED_FEED_SOURCE_TYPES = Object.freeze(['rss', 'jooble', 'hacker_news']);
const SEARCH_RESULT_TYPES = Object.freeze(['job_posting', 'career_page', 'ats_board', 'unknown']);
const SEARCH_RESULT_INGESTION_STATUSES = Object.freeze(['pending', 'running', 'succeeded', 'ignored', 'failed']);
const JOB_OBSERVATION_KINDS = Object.freeze(['registered_source', 'tavily_search', 'user_submission']);
const DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES = Object.freeze([
  'SOURCE_TIMEOUT',
  'SOURCE_FETCH_FAILED',
  'SOURCE_HTTP_ERROR',
  'SOURCE_DNS_FAILED',
]);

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
  DISCOVERY_PROVIDER_TYPES,
  DISCOVERY_QUERY_COHORT_NONE,
  DISCOVERY_QUERY_EXPLORATION_SHARE,
  DISCOVERY_QUERY_CANDIDATE_POOL_MULTIPLIER,
  DISCOVERY_QUERY_CANDIDATE_POOL_MAX,
  DISCOVERY_QUERY_METRIC_FIELDS,
  DISCOVERY_QUERY_OPTIMIZATION_MAX_ADJUSTMENT,
  DISCOVERY_QUERY_OPTIMIZATION_MIN_RESULTS,
  DISCOVERY_QUERY_OPTIMIZATION_MIN_RUNS,
  DISCOVERY_HEALTH_STATUSES,
  DISCOVERY_DASHBOARD_PERIODS,
  DISCOVERY_DASHBOARD_MAX_RANGE_DAYS,
  DISCOVERY_DASHBOARD_DEFAULT_PAGE_SIZE,
  DISCOVERY_DASHBOARD_MAX_PAGE_SIZE,
  DISCOVERY_DASHBOARD_MAX_PAGE,
  DISCOVERY_RUN_METRIC_FIELDS,
  DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES,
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
