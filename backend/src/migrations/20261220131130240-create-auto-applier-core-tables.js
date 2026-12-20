'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // MariaDB commits DDL independently; inspect partially-created tables before retrying a failed run.
    const tableOptions = {
      engine: 'InnoDB',
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
    };
    const primaryKey = () => ({
      type: Sequelize.UUID,
      defaultValue: Sequelize.UUIDV4,
      allowNull: false,
      primaryKey: true,
    });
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
    const jsonArray = () => ({
      type: Sequelize.JSON,
      allowNull: false,
    });

    await queryInterface.createTable('resumes', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      original_filename: { type: Sequelize.STRING(255), allowNull: false },
      storage_key: { type: Sequelize.STRING(500), allowNull: false },
      file_type: { type: Sequelize.STRING(20), allowNull: false },
      file_size: { type: Sequelize.BIGINT.UNSIGNED, allowNull: true },
      parsed_text: { type: Sequelize.TEXT('long'), allowNull: true },
      extracted_data: { type: Sequelize.JSON, allowNull: true },
      parsing_status: {
        type: Sequelize.ENUM('pending', 'processing', 'completed', 'failed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      is_primary: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        resumes_storage_key_unique: { fields: ['storage_key'] },
        resumes_id_user_unique: { fields: ['id', 'user_id'] },
      },
    });

    await queryInterface.createTable('user_profiles', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      headline: { type: Sequelize.STRING(255), allowNull: true },
      summary: { type: Sequelize.TEXT, allowNull: true },
      phone: { type: Sequelize.STRING(20), allowNull: true },
      current_location: { type: Sequelize.STRING(255), allowNull: true },
      total_experience_months: {
        type: Sequelize.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      current_job_title: { type: Sequelize.STRING(255), allowNull: true },
      skills: jsonArray(),
      work_experience: jsonArray(),
      education: jsonArray(),
      projects: jsonArray(),
      certifications: jsonArray(),
      preferred_roles: jsonArray(),
      preferred_locations: jsonArray(),
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        user_profiles_user_unique: { fields: ['user_id'] },
      },
    });

    await queryInterface.createTable('jobs', {
      id: primaryKey(),
      title: { type: Sequelize.STRING(255), allowNull: false },
      company_name: { type: Sequelize.STRING(255), allowNull: false },
      description: { type: Sequelize.TEXT('long'), allowNull: true },
      requirements: { type: Sequelize.JSON, allowNull: true },
      responsibilities: { type: Sequelize.JSON, allowNull: true },
      experience_min_months: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
      experience_max_months: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
      salary_min: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      salary_max: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      salary_currency: {
        type: Sequelize.STRING(10),
        allowNull: false,
        defaultValue: 'INR',
      },
      employment_type: { type: Sequelize.STRING(50), allowNull: true },
      work_mode: { type: Sequelize.STRING(30), allowNull: true },
      city: { type: Sequelize.STRING(100), allowNull: true },
      state: { type: Sequelize.STRING(100), allowNull: true },
      country: { type: Sequelize.STRING(100), allowNull: true },
      source_name: { type: Sequelize.STRING(100), allowNull: false },
      source_job_id: { type: Sequelize.STRING(255), allowNull: true },
      source_url: { type: Sequelize.STRING(1000), allowNull: true },
      posted_at: { type: Sequelize.DATE, allowNull: true },
      application_deadline: { type: Sequelize.DATE, allowNull: true },
      job_status: {
        type: Sequelize.ENUM('active', 'expired', 'closed'),
        allowNull: false,
        defaultValue: 'active',
      },
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        jobs_source_external_id_unique: { fields: ['source_name', 'source_job_id'] },
      },
    });

    await queryInterface.createTable('job_matches', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      job_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'jobs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      resume_id: { type: Sequelize.UUID, allowNull: false },
      match_score: { type: Sequelize.DECIMAL(5, 2), allowNull: false },
      eligibility_status: {
        type: Sequelize.ENUM('eligible', 'partially_eligible', 'ineligible', 'unknown'),
        allowNull: false,
        defaultValue: 'unknown',
      },
      matched_skills: jsonArray(),
      missing_skills: jsonArray(),
      explanation: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        job_matches_user_job_resume_unique: { fields: ['user_id', 'job_id', 'resume_id'] },
      },
    });

    await queryInterface.createTable('notifications', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      type: { type: Sequelize.STRING(50), allowNull: false },
      title: { type: Sequelize.STRING(255), allowNull: false },
      message: { type: Sequelize.TEXT, allowNull: false },
      reference_type: { type: Sequelize.STRING(50), allowNull: true },
      // Polymorphic references intentionally have no conventional foreign key.
      reference_id: { type: Sequelize.UUID, allowNull: true },
      is_read: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      read_at: { type: Sequelize.DATE, allowNull: true },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    }, tableOptions);

    await queryInterface.createTable('notification_preferences', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      in_app_enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      email_enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      new_job_alerts: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      walkin_alerts: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      application_alerts: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        notification_preferences_user_unique: { fields: ['user_id'] },
      },
    });

    await queryInterface.createTable('applications', {
      id: primaryKey(),
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      job_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'jobs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      resume_id: { type: Sequelize.UUID, allowNull: false },
      status: {
        type: Sequelize.ENUM(
          'draft',
          'pending_approval',
          'applied',
          'assessment',
          'interview',
          'rejected',
          'offer',
          'withdrawn',
        ),
        allowNull: false,
        defaultValue: 'draft',
      },
      application_method: {
        type: Sequelize.ENUM('email', 'website', 'referral', 'manual'),
        allowNull: false,
        defaultValue: 'manual',
      },
      applied_at: { type: Sequelize.DATE, allowNull: true },
      external_application_url: { type: Sequelize.STRING(1000), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps(),
    }, {
      ...tableOptions,
      uniqueKeys: {
        applications_user_job_unique: { fields: ['user_id', 'job_id'] },
      },
    });

    // Sequelize v6 omits MariaDB JSON defaults from CREATE TABLE, so set these verified defaults explicitly.
    await queryInterface.sequelize.query(`
      ALTER TABLE \`user_profiles\`
        MODIFY \`skills\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`work_experience\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`education\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`projects\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`certifications\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`preferred_roles\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`preferred_locations\` JSON NOT NULL DEFAULT ('[]')
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE \`job_matches\`
        MODIFY \`matched_skills\` JSON NOT NULL DEFAULT ('[]'),
        MODIFY \`missing_skills\` JSON NOT NULL DEFAULT ('[]')
    `);

    await queryInterface.addConstraint('job_matches', {
      fields: ['resume_id', 'user_id'],
      type: 'foreign key',
      name: 'job_matches_resume_owner_fk',
      references: { table: 'resumes', fields: ['id', 'user_id'] },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('applications', {
      fields: ['resume_id', 'user_id'],
      type: 'foreign key',
      name: 'applications_resume_owner_fk',
      references: { table: 'resumes', fields: ['id', 'user_id'] },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
    });

    await queryInterface.addIndex('resumes', ['user_id', 'is_primary'], {
      name: 'resumes_user_primary_idx',
    });
    await queryInterface.addIndex('resumes', ['user_id', 'created_at'], {
      name: 'resumes_user_created_idx',
    });
    await queryInterface.addIndex('jobs', ['title'], { name: 'jobs_title_idx' });
    await queryInterface.addIndex('jobs', ['company_name'], { name: 'jobs_company_idx' });
    await queryInterface.addIndex('jobs', ['city'], { name: 'jobs_city_idx' });
    await queryInterface.addIndex('jobs', ['job_status', 'posted_at'], {
      name: 'jobs_status_posted_idx',
    });
    await queryInterface.addIndex('job_matches', ['user_id', 'created_at'], {
      name: 'job_matches_user_created_idx',
    });
    await queryInterface.addIndex('job_matches', ['job_id', 'created_at'], {
      name: 'job_matches_job_created_idx',
    });
    await queryInterface.addIndex('notifications', ['user_id', 'is_read', 'created_at'], {
      name: 'notifications_user_read_created_idx',
    });
    await queryInterface.addIndex('applications', ['user_id', 'status', 'created_at'], {
      name: 'applications_user_status_created_idx',
    });
    await queryInterface.addIndex('applications', ['job_id', 'status'], {
      name: 'applications_job_status_idx',
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('applications');
    await queryInterface.dropTable('notification_preferences');
    await queryInterface.dropTable('notifications');
    await queryInterface.dropTable('job_matches');
    await queryInterface.dropTable('jobs');
    await queryInterface.dropTable('user_profiles');
    await queryInterface.dropTable('resumes');
  },
};
