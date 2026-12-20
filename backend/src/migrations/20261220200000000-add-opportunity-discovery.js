'use strict';

async function hasColumn(queryInterface, tableName, columnName) {
  const columns = await queryInterface.describeTable(tableName);
  return Boolean(columns[columnName]);
}

async function addColumnIfMissing(queryInterface, tableName, columnName, definition) {
  if (!(await hasColumn(queryInterface, tableName, columnName))) {
    await queryInterface.addColumn(tableName, columnName, definition);
  }
}

async function removeColumnIfPresent(queryInterface, tableName, columnName) {
  if (await hasColumn(queryInterface, tableName, columnName)) {
    await queryInterface.removeColumn(tableName, columnName);
  }
}

async function hasIndex(queryInterface, tableName, indexName) {
  const indexes = await queryInterface.showIndex(tableName);
  return indexes.some((index) => index.name === indexName);
}

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => {
    const name = typeof table === 'string' ? table : table?.tableName;
    return typeof name === 'string' && name.toLowerCase() === expectedName.toLowerCase();
  });
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableOptions = {
      engine: 'InnoDB',
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
    };
    const timestamps = () => ({
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    const jobsTable = 'jobs';
    const jobColumns = {
      required_skills: { type: Sequelize.JSON, allowNull: true },
      preferred_skills: { type: Sequelize.JSON, allowNull: true },
      hr_email: { type: Sequelize.STRING(254), allowNull: true },
      email_application_evidence: { type: Sequelize.TEXT, allowNull: true },
      application_method: {
        type: Sequelize.ENUM('email', 'website', 'unknown'),
        allowNull: false,
        defaultValue: 'unknown',
      },
      application_url: { type: Sequelize.STRING(1000), allowNull: true },
      salary_text: { type: Sequelize.STRING(255), allowNull: true },
      joining_preference: { type: Sequelize.STRING(100), allowNull: true },
      verification_status: {
        type: Sequelize.ENUM('verified_from_source', 'pending_review', 'unverified', 'suspicious'),
        allowNull: false,
        defaultValue: 'pending_review',
      },
      field_evidence: { type: Sequelize.JSON, allowNull: true },
      source_urls: { type: Sequelize.JSON, allowNull: true },
      fingerprint: { type: Sequelize.CHAR(64), allowNull: true },
      experience_min_is_strict: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      experience_max_is_strict: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      last_seen_at: { type: Sequelize.DATE, allowNull: true },
      last_verified_at: { type: Sequelize.DATE, allowNull: true },
    };
    for (const [columnName, definition] of Object.entries(jobColumns)) {
      await addColumnIfMissing(queryInterface, jobsTable, columnName, definition);
    }

    if (!(await hasIndex(queryInterface, jobsTable, 'jobs_fingerprint_idx'))) {
      await queryInterface.addIndex(jobsTable, ['fingerprint'], { name: 'jobs_fingerprint_idx' });
    }
    if (!(await hasIndex(queryInterface, jobsTable, 'jobs_email_verification_idx'))) {
      await queryInterface.addIndex(jobsTable, ['application_method', 'verification_status', 'job_status'], {
        name: 'jobs_email_verification_idx',
      });
    }

    if (!(await tableExists(queryInterface, 'walkin_drives'))) {
      await queryInterface.createTable('walkin_drives', {
        id: {
          type: Sequelize.UUID,
          defaultValue: Sequelize.UUIDV4,
          allowNull: false,
          primaryKey: true,
        },
        company_name: { type: Sequelize.STRING(255), allowNull: false },
        job_title: { type: Sequelize.STRING(255), allowNull: false },
        description: { type: Sequelize.TEXT('long'), allowNull: true },
        required_skills: { type: Sequelize.JSON, allowNull: true },
        preferred_skills: { type: Sequelize.JSON, allowNull: true },
        responsibilities: { type: Sequelize.JSON, allowNull: true },
        employment_type: { type: Sequelize.STRING(50), allowNull: true },
        work_mode: { type: Sequelize.STRING(30), allowNull: true },
        salary_text: { type: Sequelize.STRING(255), allowNull: true },
        education: { type: Sequelize.JSON, allowNull: true },
        passing_years: { type: Sequelize.JSON, allowNull: true },
        graduation_years_are_strict: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        experience_min_months: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        experience_max_months: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        experience_min_is_strict: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        experience_max_is_strict: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        drive_date: { type: Sequelize.DATEONLY, allowNull: true },
        reporting_start_time: { type: Sequelize.TIME, allowNull: true },
        reporting_end_time: { type: Sequelize.TIME, allowNull: true },
        venue_address: { type: Sequelize.TEXT, allowNull: true },
        city: { type: Sequelize.STRING(100), allowNull: true },
        state: { type: Sequelize.STRING(100), allowNull: true },
        country: { type: Sequelize.STRING(100), allowNull: true },
        documents_required: { type: Sequelize.JSON, allowNull: true },
        interview_rounds: { type: Sequelize.JSON, allowNull: true },
        registration_url: { type: Sequelize.STRING(1000), allowNull: true },
        registration_deadline: { type: Sequelize.DATEONLY, allowNull: true },
        contact_email: { type: Sequelize.STRING(254), allowNull: true },
        contact_email_evidence: { type: Sequelize.TEXT, allowNull: true },
        source_name: { type: Sequelize.STRING(100), allowNull: false },
        source_job_id: { type: Sequelize.STRING(255), allowNull: true },
        source_url: { type: Sequelize.STRING(1000), allowNull: false },
        source_urls: { type: Sequelize.JSON, allowNull: true },
        fingerprint: { type: Sequelize.CHAR(64), allowNull: false },
        field_evidence: { type: Sequelize.JSON, allowNull: true },
        verification_status: {
          type: Sequelize.ENUM('verified_from_source', 'pending_review', 'unverified', 'suspicious'),
          allowNull: false,
          defaultValue: 'pending_review',
        },
        drive_status: {
          type: Sequelize.ENUM('upcoming', 'cancelled', 'postponed', 'expired', 'unknown'),
          allowNull: false,
          defaultValue: 'unknown',
        },
        posted_at: { type: Sequelize.DATE, allowNull: true },
        last_seen_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        last_verified_at: { type: Sequelize.DATE, allowNull: true },
        ...timestamps(),
      }, {
        ...tableOptions,
        uniqueKeys: {
          walkin_drives_source_external_id_unique: { fields: ['source_name', 'source_job_id'] },
        },
      });
    }

    const walkinColumns = {
      preferred_skills: { type: Sequelize.JSON, allowNull: true },
      responsibilities: { type: Sequelize.JSON, allowNull: true },
      employment_type: { type: Sequelize.STRING(50), allowNull: true },
      work_mode: { type: Sequelize.STRING(30), allowNull: true },
      salary_text: { type: Sequelize.STRING(255), allowNull: true },
    };
    for (const [columnName, definition] of Object.entries(walkinColumns)) {
      await addColumnIfMissing(queryInterface, 'walkin_drives', columnName, definition);
    }

    if (!(await hasIndex(queryInterface, 'walkin_drives', 'walkin_drives_fingerprint_idx'))) {
      await queryInterface.addIndex('walkin_drives', ['fingerprint'], { name: 'walkin_drives_fingerprint_idx' });
    }
    if (!(await hasIndex(queryInterface, 'walkin_drives', 'walkin_drives_date_city_idx'))) {
      await queryInterface.addIndex('walkin_drives', ['drive_status', 'drive_date', 'city'], {
        name: 'walkin_drives_date_city_idx',
      });
    }

    if (!(await tableExists(queryInterface, 'discovery_daily_usage'))) {
      await queryInterface.createTable('discovery_daily_usage', {
        usage_date: { type: Sequelize.DATEONLY, allowNull: false, primaryKey: true },
        requests_used: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        updated_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
      }, tableOptions);
    }

    if (!(await tableExists(queryInterface, 'discovery_runs'))) {
      await queryInterface.createTable('discovery_runs', {
        id: {
          type: Sequelize.UUID,
          defaultValue: Sequelize.UUIDV4,
          allowNull: false,
          primaryKey: true,
        },
        run_type: { type: Sequelize.ENUM('manual', 'scheduled'), allowNull: false },
        status: { type: Sequelize.ENUM('running', 'succeeded', 'failed'), allowNull: false },
        api_requests: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        results_seen: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        pages_processed: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        jobs_saved: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        drives_saved: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        error_code: { type: Sequelize.STRING(64), allowNull: true },
        started_at: { type: Sequelize.DATE, allowNull: false },
        finished_at: { type: Sequelize.DATE, allowNull: true },
        ...timestamps(),
      }, tableOptions);
    }
    if (!(await hasIndex(queryInterface, 'discovery_runs', 'discovery_runs_created_idx'))) {
      await queryInterface.addIndex('discovery_runs', ['created_at'], { name: 'discovery_runs_created_idx' });
    }
    await queryInterface.changeColumn('discovery_runs', 'status', {
      type: Sequelize.ENUM('running', 'succeeded', 'partial', 'failed'),
      allowNull: false,
    });

    await addColumnIfMissing(queryInterface, 'notifications', 'dedupe_key', {
      type: Sequelize.CHAR(64),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'email_status', {
      type: Sequelize.ENUM('not_requested', 'pending', 'sent', 'failed'),
      allowNull: false,
      defaultValue: 'not_requested',
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'email_error_code', {
      type: Sequelize.STRING(64),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'email_sent_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    if (!(await hasIndex(queryInterface, 'notifications', 'notifications_dedupe_key_unique'))) {
      await queryInterface.addIndex('notifications', ['dedupe_key'], {
        name: 'notifications_dedupe_key_unique',
        unique: true,
      });
    }

    await addColumnIfMissing(queryInterface, 'applications', 'draft_subject', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'applications', 'draft_body', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'applications', 'drafted_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'applications', 'user_approved_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    if (await tableExists(queryInterface, 'applications')) {
      await removeColumnIfPresent(queryInterface, 'applications', 'user_approved_at');
      await removeColumnIfPresent(queryInterface, 'applications', 'drafted_at');
      await removeColumnIfPresent(queryInterface, 'applications', 'draft_body');
      await removeColumnIfPresent(queryInterface, 'applications', 'draft_subject');
    }
    if (await tableExists(queryInterface, 'notifications')) {
      if (await hasIndex(queryInterface, 'notifications', 'notifications_dedupe_key_unique')) {
        await queryInterface.removeIndex('notifications', 'notifications_dedupe_key_unique');
      }
      await removeColumnIfPresent(queryInterface, 'notifications', 'dedupe_key');
      await removeColumnIfPresent(queryInterface, 'notifications', 'email_sent_at');
      await removeColumnIfPresent(queryInterface, 'notifications', 'email_error_code');
      await removeColumnIfPresent(queryInterface, 'notifications', 'email_status');
    }
    if (await tableExists(queryInterface, 'discovery_runs')) {
      await queryInterface.dropTable('discovery_runs');
    }
    if (await tableExists(queryInterface, 'discovery_daily_usage')) {
      await queryInterface.dropTable('discovery_daily_usage');
    }
    if (await tableExists(queryInterface, 'walkin_drives')) {
      await queryInterface.dropTable('walkin_drives');
    }
    if (await tableExists(queryInterface, 'jobs')) {
      for (const indexName of ['jobs_email_verification_idx', 'jobs_fingerprint_idx']) {
        if (await hasIndex(queryInterface, 'jobs', indexName)) {
          await queryInterface.removeIndex('jobs', indexName);
        }
      }
      for (const columnName of [
        'last_verified_at', 'last_seen_at', 'experience_max_is_strict', 'experience_min_is_strict', 'fingerprint', 'source_urls',
        'field_evidence', 'verification_status', 'joining_preference', 'salary_text', 'application_url', 'application_method',
        'email_application_evidence', 'hr_email', 'preferred_skills', 'required_skills',
      ]) {
        await removeColumnIfPresent(queryInterface, 'jobs', columnName);
      }
    }
  },
};
