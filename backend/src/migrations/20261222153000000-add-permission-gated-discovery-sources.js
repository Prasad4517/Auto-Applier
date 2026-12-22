'use strict';

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => {
    const name = typeof table === 'string' ? table : table?.tableName;
    return typeof name === 'string' && name.toLowerCase() === expectedName.toLowerCase();
  });
}

async function hasColumn(queryInterface, tableName, columnName) {
  const columns = await queryInterface.describeTable(tableName);
  return Boolean(columns[columnName]);
}

async function addColumnIfMissing(queryInterface, tableName, columnName, definition) {
  if (!(await hasColumn(queryInterface, tableName, columnName))) {
    await queryInterface.addColumn(tableName, columnName, definition);
  }
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) {
    await queryInterface.addIndex(tableName, fields, options);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableOptions = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };
    const timestamps = () => ({
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });

    if (!(await tableExists(queryInterface, 'discovery_sources'))) {
      await queryInterface.createTable('discovery_sources', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        source_type: { type: Sequelize.ENUM('greenhouse', 'lever', 'ashby'), allowNull: false },
        source_key: { type: Sequelize.STRING(160), allowNull: false },
        company_name: { type: Sequelize.STRING(255), allowNull: false },
        board_identifier: { type: Sequelize.STRING(128), allowNull: false },
        base_url: { type: Sequelize.STRING(1000), allowNull: false },
        country: { type: Sequelize.STRING(100), allowNull: true },
        permission_status: {
          type: Sequelize.ENUM('pending_review', 'approved', 'blocked'),
          allowNull: false,
          defaultValue: 'pending_review',
        },
        permission_reference: { type: Sequelize.STRING(1000), allowNull: true },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        scan_interval_minutes: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 180 },
        last_scanned_at: { type: Sequelize.DATE, allowNull: true },
        last_error_code: { type: Sequelize.STRING(64), allowNull: true },
        ...timestamps(),
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_sources', ['source_key'], {
      name: 'discovery_sources_source_key_unique', unique: true,
    });
    await ensureIndex(queryInterface, 'discovery_sources', ['enabled', 'permission_status'], {
      name: 'discovery_sources_enabled_permission_idx',
    });
    await ensureIndex(queryInterface, 'discovery_sources', ['source_type'], { name: 'discovery_sources_type_idx' });

    if (!(await tableExists(queryInterface, 'discovery_source_checkpoints'))) {
      await queryInterface.createTable('discovery_source_checkpoints', {
        source_id: {
          type: Sequelize.UUID,
          allowNull: false,
          primaryKey: true,
          references: { model: 'discovery_sources', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        cursor: { type: Sequelize.TEXT, allowNull: true },
        last_success_at: { type: Sequelize.DATE, allowNull: true },
        next_run_at: { type: Sequelize.DATE, allowNull: true },
        failure_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        last_error_code: { type: Sequelize.STRING(64), allowNull: true },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_source_checkpoints', ['next_run_at'], {
      name: 'discovery_source_checkpoints_due_idx',
    });

    if (!(await tableExists(queryInterface, 'job_observations'))) {
      await queryInterface.createTable('job_observations', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        job_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: { model: 'jobs', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        source_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: { model: 'discovery_sources', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        source_job_id: { type: Sequelize.STRING(255), allowNull: false },
        source_url: { type: Sequelize.STRING(1000), allowNull: false },
        first_seen_at: { type: Sequelize.DATE, allowNull: false },
        last_seen_at: { type: Sequelize.DATE, allowNull: false },
        source_posted_at: { type: Sequelize.DATE, allowNull: true },
        posted_at_precision: {
          type: Sequelize.ENUM('timestamp', 'day', 'unknown'),
          allowNull: false,
          defaultValue: 'unknown',
        },
        content_hash: { type: Sequelize.CHAR(64), allowNull: false },
        evidence: { type: Sequelize.JSON, allowNull: true },
        ...timestamps(),
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'job_observations', ['source_id', 'source_job_id'], {
      name: 'job_observations_source_job_unique', unique: true,
    });
    await ensureIndex(queryInterface, 'job_observations', ['job_id', 'last_seen_at'], {
      name: 'job_observations_job_last_seen_idx',
    });

    await addColumnIfMissing(queryInterface, 'jobs', 'posted_at_precision', {
      type: Sequelize.ENUM('timestamp', 'day', 'unknown'), allowNull: false, defaultValue: 'unknown',
    });
    await addColumnIfMissing(queryInterface, 'jobs', 'first_seen_at', { type: Sequelize.DATE, allowNull: true });
    await addColumnIfMissing(queryInterface, 'jobs', 'passing_years', { type: Sequelize.JSON, allowNull: true });
    await addColumnIfMissing(queryInterface, 'jobs', 'graduation_years_are_strict', {
      type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false,
    });
  },

  async down(queryInterface) {
    for (const tableName of ['job_observations', 'discovery_source_checkpoints', 'discovery_sources']) {
      if (await tableExists(queryInterface, tableName)) await queryInterface.dropTable(tableName);
    }
    for (const columnName of ['graduation_years_are_strict', 'passing_years', 'first_seen_at', 'posted_at_precision']) {
      if (await hasColumn(queryInterface, 'jobs', columnName)) await queryInterface.removeColumn('jobs', columnName);
    }
  },
};
