'use strict';

require('./config/database-settings');

const app = require('./app');
const { sequelize } = require('./models');
const { startResumeWorker } = require('./modules/resume/resume-worker');
const { startDiscoveryScheduler } = require('./modules/discovery/discovery-scheduler');
const { startApplicationWorker } = require('./modules/applications/application-worker');
const { waitForManualDiscoveryRun } = require('./modules/discovery/discovery-controller');
const port = Number(process.env.PORT || 5000);

if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

function describeConnectionFailure(error) {
  const code = error && (error.original?.code || error.parent?.code || error.code);
  switch (code) {
    case 'ECONNREFUSED':
      return 'MariaDB refused the connection. Check that the service is running and DB_HOST/DB_PORT are correct.';
    case 'ER_ACCESS_DENIED_ERROR':
      return 'MariaDB rejected the configured credentials. Check DB_USER and DB_PASSWORD.';
    case 'ER_BAD_DB_ERROR':
      return 'The configured database does not exist or is not accessible. Check DB_NAME.';
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return 'The MariaDB connection timed out. Check the server and DB_CONNECT_TIMEOUT.';
    default:
      return 'Could not connect to MariaDB. Check the database settings and server logs.';
  }
}

async function verifyResumeSchema() {
  const queryInterface = sequelize.getQueryInterface();
  const resumeColumns = await queryInterface.describeTable('resumes');
  const profileColumns = await queryInterface.describeTable('user_profiles');
  const requiredResumeColumns = [
    'processing_attempts', 'processing_started_at', 'next_attempt_at',
    'processing_error_code', 'malware_scan_status', 'ai_processing_consent_at',
  ];
  const requiredProfileColumns = ['full_name', 'full_time_experience_months', 'internship_experience_months', 'linkedin_url', 'github_url', 'portfolio_url'];
  const missing = [
    ...requiredResumeColumns.filter((column) => !resumeColumns[column]).map((column) => `resumes.${column}`),
    ...requiredProfileColumns.filter((column) => !profileColumns[column]).map((column) => `user_profiles.${column}`),
  ];
  if (!String(resumeColumns.parsing_status?.type || '').includes('review_required')) {
    missing.push('resumes.parsing_status(review_required)');
  }
  if (profileColumns.total_experience_months && !profileColumns.total_experience_months.allowNull) {
    missing.push('user_profiles.total_experience_months(nullable)');
  }
  return missing;
}

async function verifyDiscoverySchema() {
  const queryInterface = sequelize.getQueryInterface();
  const jobColumns = await queryInterface.describeTable('jobs');
  const notificationColumns = await queryInterface.describeTable('notifications');
  const applicationColumns = await queryInterface.describeTable('applications');
  const driveColumns = await queryInterface.describeTable('walkin_drives');
  const dailyUsageColumns = await queryInterface.describeTable('discovery_daily_usage');
  const runColumns = await queryInterface.describeTable('discovery_runs');
  const sourceColumns = await queryInterface.describeTable('discovery_sources');
  const searchResultColumns = await queryInterface.describeTable('discovery_search_results');
  const providerUsageColumns = await queryInterface.describeTable('discovery_provider_usage');
  const checkpointColumns = await queryInterface.describeTable('discovery_source_checkpoints');
  const observationColumns = await queryInterface.describeTable('job_observations');
  const duplicateColumns = await queryInterface.describeTable('job_duplicate_candidates');
  const tableNames = (await queryInterface.showAllTables()).map((entry) => String(typeof entry === 'string' ? entry : entry?.tableName).toLowerCase());
  const hasQueryMetrics = tableNames.includes('discovery_query_metrics');
  const hasSearchResultQueries = tableNames.includes('discovery_search_result_queries');
  const queryMetricColumns = hasQueryMetrics ? await queryInterface.describeTable('discovery_query_metrics') : {};
  const resultQueryColumns = hasSearchResultQueries ? await queryInterface.describeTable('discovery_search_result_queries') : {};
  const queryMetricIndexes = hasQueryMetrics ? await queryInterface.showIndex('discovery_query_metrics') : [];
  const resultQueryIndexes = hasSearchResultQueries ? await queryInterface.showIndex('discovery_search_result_queries') : [];
  const requiredJobColumns = [
    'required_skills', 'preferred_skills', 'hr_email', 'email_application_evidence', 'application_method',
    'application_url', 'verification_status', 'field_evidence', 'source_urls', 'fingerprint',
    'salary_text', 'salary_min', 'salary_max', 'salary_currency', 'responsibilities', 'joining_preference', 'experience_min_is_strict', 'experience_max_is_strict', 'last_seen_at', 'last_verified_at',
    'posted_at_precision', 'first_seen_at', 'passing_years', 'graduation_years_are_strict',
    'risk_status', 'risk_flags', 'requisition_id',
  ];
  const requiredDriveColumns = [
    'company_name', 'job_title', 'drive_date', 'venue_address', 'required_skills', 'passing_years',
    'preferred_skills', 'responsibilities', 'employment_type', 'work_mode', 'salary_text',
    'source_url', 'fingerprint', 'verification_status', 'drive_status',
  ];
  const missing = [
    ...requiredJobColumns.filter((column) => !jobColumns[column]).map((column) => `jobs.${column}`),
    ...requiredDriveColumns.filter((column) => !driveColumns[column]).map((column) => `walkin_drives.${column}`),
    ...['dedupe_key', 'email_status', 'email_error_code', 'email_sent_at'].filter((column) => !notificationColumns[column]).map((column) => `notifications.${column}`),
    ...['draft_subject', 'draft_body', 'drafted_at', 'user_approved_at'].filter((column) => !applicationColumns[column]).map((column) => `applications.${column}`),
    ...['usage_date', 'requests_used'].filter((column) => !dailyUsageColumns[column]).map((column) => `discovery_daily_usage.${column}`),
    ...[
      'run_type', 'status', 'provider', 'source_id', 'api_requests', 'results_seen', 'pages_processed', 'jobs_saved', 'drives_saved',
      'started_at', 'finished_at', 'queries_executed', 'results_returned', 'unique_jobs_discovered', 'verified_jobs', 'fresh_jobs',
      'email_application_jobs', 'portal_application_jobs', 'walkin_drives', 'duplicate_candidates', 'rejected_results', 'provider_failures',
      'failed_requests', 'credits_consumed', 'extraction_attempts', 'extraction_successes', 'jobs_with_duplicate_candidate',
      'evaluated_matches', 'relevant_matches', 'duration_ms', 'error_code',
    ].filter((column) => !runColumns[column]).map((column) => `discovery_runs.${column}`),
    ...['source_type', 'source_key', 'company_name', 'board_identifier', 'source_config', 'permission_status', 'permission_reference', 'discovery_origin', 'discovered_from_search_result_id', 'board_validation_status', 'board_validated_at', 'board_validation_code', 'enabled', 'scan_interval_minutes', 'request_limit_per_run', 'result_limit_per_run', 'retention_days', 'last_scanned_at', 'last_error_code']
      .filter((column) => !sourceColumns[column]).map((column) => `discovery_sources.${column}`),
    ...['provider', 'result_url', 'result_type', 'board_candidate_processed_at', 'ingestion_status', 'ingestion_attempts', 'last_ingestion_error_code', 'last_ingestion_attempt_at', 'next_ingestion_at', 'ingested_at', 'canonical_job_id']
      .filter((column) => !searchResultColumns[column]).map((column) => `discovery_search_results.${column}`),
    ...['extract_request_count', 'extract_credits_used', 'extract_credits_reserved']
      .filter((column) => !providerUsageColumns[column]).map((column) => `discovery_provider_usage.${column}`),
    ...['source_id', 'cursor', 'last_success_at', 'next_run_at', 'failure_count', 'last_error_code']
      .filter((column) => !checkpointColumns[column]).map((column) => `discovery_source_checkpoints.${column}`),
    ...['job_id', 'source_id', 'source_kind', 'source_name', 'submitted_by_user_id', 'observation_key', 'source_job_id', 'source_url', 'first_seen_at', 'last_seen_at', 'source_posted_at', 'posted_at_precision', 'content_hash']
      .filter((column) => !observationColumns[column]).map((column) => `job_observations.${column}`),
    ...['job_a_id', 'job_b_id', 'similarity_score', 'reason', 'status', 'reviewed_by', 'reviewed_at']
      .filter((column) => !duplicateColumns[column]).map((column) => `job_duplicate_candidates.${column}`),
  ];
  if (!hasQueryMetrics) missing.push('discovery_query_metrics table (apply the 6F quality-metrics migration)');
  if (!hasSearchResultQueries) missing.push('discovery_search_result_queries table (apply the 6F quality-metrics migration)');
  if (hasQueryMetrics) {
    for (const column of [
      'run_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind', 'priority_score', 'priority_adjustment', 'priority_reason',
      'queries_attempted', 'results_returned', 'failed_requests', 'extraction_attempts', 'extraction_successes', 'verified_jobs',
      'fresh_verified_jobs', 'email_application_jobs', 'duplicate_candidates', 'jobs_with_duplicate_candidate', 'rejected_results',
      'evaluated_matches', 'relevant_matches', 'credits_consumed',
    ]) {
      if (!queryMetricColumns[column]) missing.push(`discovery_query_metrics.${column}`);
    }
    for (const name of ['discovery_query_metrics_run_group_uq', 'discovery_query_metrics_provider_kind_created_idx', 'discovery_query_metrics_group_created_idx']) {
      if (!queryMetricIndexes.some((index) => index.name === name)) missing.push(`discovery_query_metrics index ${name}`);
    }
  }
  if (hasSearchResultQueries) {
    for (const column of ['search_result_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind', 'first_seen_at', 'last_seen_at']) {
      if (!resultQueryColumns[column]) missing.push(`discovery_search_result_queries.${column}`);
    }
    for (const name of ['discovery_search_result_query_group_uq', 'discovery_search_result_query_group_idx']) {
      if (!resultQueryIndexes.some((index) => index.name === name)) missing.push(`discovery_search_result_queries index ${name}`);
    }
  }
  if (observationColumns.source_id && observationColumns.source_id.allowNull !== true) missing.push('job_observations.source_id must allow NULL for Tavily and user observations');
  if (observationColumns.source_url && observationColumns.source_url.allowNull !== true) missing.push('job_observations.source_url must allow NULL for pasted user submissions');
  return missing;
}

async function verifyMailboxSchema() {
  const queryInterface = sequelize.getQueryInterface();
  const connectionColumns = await queryInterface.describeTable('gmail_connections');
  const consentColumns = await queryInterface.describeTable('automatic_send_consents');
  const attemptColumns = await queryInterface.describeTable('google_oauth_attempts');
  const required = [
    ...['user_id', 'google_subject', 'email', 'scopes', 'token_ciphertext', 'token_iv', 'token_auth_tag', 'token_key_id', 'token_expires_at', 'state', 'connected_at', 'revoked_at']
      .filter((column) => !connectionColumns[column]).map((column) => `gmail_connections.${column}`),
    ...['user_id', 'policy_version', 'state', 'accepted_at', 'paused_at', 'withdrawn_at']
      .filter((column) => !consentColumns[column]).map((column) => `automatic_send_consents.${column}`),
    ...['user_id', 'state_hash', 'verifier_ciphertext', 'verifier_iv', 'verifier_auth_tag', 'verifier_key_id', 'expires_at']
      .filter((column) => !attemptColumns[column]).map((column) => `google_oauth_attempts.${column}`),
  ];
  return required;
}

async function verifyApplicationSchema() {
  const queryInterface = sequelize.getQueryInterface();
  const consentColumns = await queryInterface.describeTable('automatic_send_consents');
  const outboxColumns = await queryInterface.describeTable('application_outbox');
  const outboxIndexes = await queryInterface.showIndex('application_outbox');
  const applicationIndexes = await queryInterface.showIndex('applications');
  const consentConstraints = await queryInterface.showConstraint('automatic_send_consents');
  const outboxConstraints = await queryInterface.showConstraint('application_outbox');
  const applicationIndexNames = new Set(applicationIndexes.map((index) => index.name));
  const consentConstraintNames = new Set(consentConstraints.map((constraint) => constraint.constraintName));
  const outboxConstraintNames = new Set(outboxConstraints.map((constraint) => constraint.constraintName));
  const missing = [
    ...['selected_resume_id'].filter((column) => !consentColumns[column]).map((column) => `automatic_send_consents.${column}`),
    ...['user_id', 'application_id', 'resume_id', 'revision', 'state', 'snapshot_ciphertext', 'snapshot_iv', 'snapshot_auth_tag', 'snapshot_key_id', 'resume_sha256', 'reserved_at', 'attempt_count', 'next_attempt_at', 'lease_token', 'lease_expires_at', 'provider_message_id', 'last_error_code', 'sent_at']
      .filter((column) => !outboxColumns[column]).map((column) => `application_outbox.${column}`),
    ...['applications_id_user_unique'].filter((name) => !applicationIndexNames.has(name)).map((name) => `applications index ${name}`),
    ...['application_outbox_revision_unique', 'application_outbox_state_due_idx', 'application_outbox_user_reserved_idx']
      .filter((name) => !outboxIndexes.some((index) => index.name === name)).map((name) => `application_outbox index ${name}`),
    ...['automatic_send_consent_resume_owner_fk'].filter((name) => !consentConstraintNames.has(name)).map((name) => `automatic_send_consents constraint ${name}`),
    ...['application_outbox_application_owner_fk', 'application_outbox_resume_owner_fk']
      .filter((name) => !outboxConstraintNames.has(name)).map((name) => `application_outbox constraint ${name}`),
  ];
  return missing;
}

async function start() {
  try {
    await sequelize.authenticate();
  } catch (error) {
    console.error(`Database startup failed: ${describeConnectionFailure(error)}`);
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  console.info('MariaDB connection established.');
  try {
    const missingResumeSchema = await verifyResumeSchema();
    if (missingResumeSchema.length > 0) {
      console.error(`Database resume schema is incomplete. Apply the resume migration first: ${missingResumeSchema.join(', ')}.`);
      await sequelize.close().catch(() => {});
      process.exitCode = 1;
      return null;
    }
  } catch (error) {
    console.error('Database resume schema is unavailable. Apply the core and resume migrations before starting the API.');
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  try {
    const missingDiscoverySchema = await verifyDiscoverySchema();
    if (missingDiscoverySchema.length > 0) {
      console.error(`Database discovery schema is incomplete. From the backend directory, run npm run db:migrate and restart the API. Missing or incompatible schema: ${missingDiscoverySchema.join(', ')}.`);
      await sequelize.close().catch(() => {});
      process.exitCode = 1;
      return null;
    }
  } catch {
    console.error('Database discovery schema is unavailable. From the backend directory, run npm run db:migrate after the core and resume migrations, then restart the API.');
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  try {
    const missingMailboxSchema = await verifyMailboxSchema();
    if (missingMailboxSchema.length > 0) {
      console.error(`Database Gmail connection schema is incomplete. Apply the Gmail OAuth and consent migration first: ${missingMailboxSchema.join(', ')}.`);
      await sequelize.close().catch(() => {});
      process.exitCode = 1;
      return null;
    }
  } catch {
    console.error('Database Gmail connection schema is unavailable. Apply the Gmail OAuth and consent migration after the core migrations.');
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  try {
    const missingApplicationSchema = await verifyApplicationSchema();
    if (missingApplicationSchema.length > 0) {
      console.error(`Database application outbox schema is incomplete. Apply the personalized application migration first: ${missingApplicationSchema.join(', ')}.`);
      await sequelize.close().catch(() => {});
      process.exitCode = 1;
      return null;
    }
  } catch {
    console.error('Database application outbox schema is unavailable. Apply the personalized application migration after the Gmail consent migration.');
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  const stopResumeWorker = startResumeWorker();
  const stopDiscoveryScheduler = startDiscoveryScheduler();
  const stopApplicationWorker = startApplicationWorker();
  const server = app.listen(port, () => {
    console.info(`Auto-Applier API listening on port ${port}.`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`${signal} received; closing the HTTP server and database connection.`);

    server.close(async (error) => {
      if (error) {
        console.error('HTTP server shutdown failed.');
        process.exitCode = 1;
      }

      try {
        await stopResumeWorker();
        await stopDiscoveryScheduler();
        await stopApplicationWorker();
        await waitForManualDiscoveryRun();
        await sequelize.close();
      } catch (closeError) {
        console.error('Database connection shutdown failed.');
        process.exitCode = 1;
      }
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

if (require.main === module) {
  start().catch(async (error) => {
    console.error(`Application startup failed: ${error.name || 'UnknownError'}.`);
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
  });
}

module.exports = { start };
