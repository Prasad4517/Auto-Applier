'use strict';

require('./config/database-settings');

const app = require('./app');
const { sequelize } = require('./models');
const { startResumeWorker } = require('./modules/resume/resume-worker');
const { startDiscoveryScheduler } = require('./modules/discovery/discovery-scheduler');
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
  const requiredProfileColumns = ['full_name', 'full_time_experience_months', 'internship_experience_months', 'linkedin_url', 'github_url'];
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
  const requiredJobColumns = [
    'required_skills', 'preferred_skills', 'hr_email', 'email_application_evidence', 'application_method',
    'application_url', 'verification_status', 'field_evidence', 'source_urls', 'fingerprint',
    'salary_text', 'joining_preference', 'experience_min_is_strict', 'experience_max_is_strict', 'last_seen_at', 'last_verified_at',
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
    ...['status', 'api_requests', 'started_at', 'finished_at'].filter((column) => !runColumns[column]).map((column) => `discovery_runs.${column}`),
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
      console.error(`Database discovery schema is incomplete. Apply the opportunity discovery migration first: ${missingDiscoverySchema.join(', ')}.`);
      await sequelize.close().catch(() => {});
      process.exitCode = 1;
      return null;
    }
  } catch {
    console.error('Database discovery schema is unavailable. Apply the opportunity discovery migration after the core and resume migrations.');
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  const stopResumeWorker = startResumeWorker();
  const stopDiscoveryScheduler = startDiscoveryScheduler();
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
