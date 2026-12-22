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
  if (await hasColumn(queryInterface, tableName, columnName)) await queryInterface.removeColumn(tableName, columnName);
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) await queryInterface.addIndex(tableName, fields, options);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('discovery_sources', 'source_type', {
      type: Sequelize.ENUM('greenhouse', 'lever', 'ashby', 'rss', 'jooble', 'hacker_news'),
      allowNull: false,
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'source_config', { type: Sequelize.JSON, allowNull: true });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'request_limit_per_run', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1,
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'result_limit_per_run', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 100,
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'retention_days', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 90,
    });

    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'ingestion_status', {
      type: Sequelize.ENUM('pending', 'running', 'succeeded', 'ignored', 'failed'),
      allowNull: false,
      defaultValue: 'pending',
    });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'ingestion_attempts', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0,
    });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'last_ingestion_error_code', { type: Sequelize.STRING(64), allowNull: true });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'last_ingestion_attempt_at', { type: Sequelize.DATE, allowNull: true });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'next_ingestion_at', { type: Sequelize.DATE, allowNull: true });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'ingested_at', { type: Sequelize.DATE, allowNull: true });
    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'canonical_job_id', {
      type: Sequelize.UUID,
      allowNull: true,
      references: { model: 'jobs', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await ensureIndex(queryInterface, 'discovery_search_results', ['ingestion_status', 'next_ingestion_at', 'last_seen_at'], {
      name: 'discovery_search_results_ingestion_due_idx',
    });

    await queryInterface.changeColumn('job_observations', 'source_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
    await queryInterface.changeColumn('job_observations', 'source_url', { type: Sequelize.STRING(1000), allowNull: true });
    await addColumnIfMissing(queryInterface, 'job_observations', 'source_kind', {
      type: Sequelize.ENUM('registered_source', 'tavily_search', 'user_submission'),
      allowNull: false,
      defaultValue: 'registered_source',
    });
    await addColumnIfMissing(queryInterface, 'job_observations', 'source_name', { type: Sequelize.STRING(100), allowNull: true });
    await addColumnIfMissing(queryInterface, 'job_observations', 'submitted_by_user_id', {
      type: Sequelize.UUID,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await addColumnIfMissing(queryInterface, 'job_observations', 'observation_key', { type: Sequelize.CHAR(64), allowNull: true });
    await queryInterface.sequelize.query(
      "UPDATE job_observations SET observation_key = SHA2(CONCAT(COALESCE(source_id, ''), ':', source_job_id), 256) WHERE observation_key IS NULL",
    );
    await queryInterface.changeColumn('job_observations', 'observation_key', {
      type: Sequelize.CHAR(64),
      allowNull: false,
    });
    await ensureIndex(queryInterface, 'job_observations', ['observation_key'], {
      name: 'job_observations_observation_key_uq', unique: true,
    });
    await ensureIndex(queryInterface, 'job_observations', ['submitted_by_user_id', 'first_seen_at'], {
      name: 'job_observations_submitter_seen_idx',
    });

    await addColumnIfMissing(queryInterface, 'discovery_provider_usage', 'extract_request_count', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0,
    });
    await addColumnIfMissing(queryInterface, 'discovery_provider_usage', 'extract_credits_used', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0,
    });
    await addColumnIfMissing(queryInterface, 'discovery_provider_usage', 'extract_credits_reserved', {
      type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0,
    });
  },

  async down(queryInterface, Sequelize) {
    const [userObservations] = await queryInterface.sequelize.query(
      'SELECT COUNT(*) AS count FROM job_observations WHERE source_id IS NULL',
    );
    if (Number(userObservations?.[0]?.count || 0) > 0) {
      throw new Error('Phase 6C-6E created source-less job observations; export or remove those records before reverting this migration.');
    }
    const [newSourceTypes] = await queryInterface.sequelize.query(
      "SELECT COUNT(*) AS count FROM discovery_sources WHERE source_type IN ('rss', 'jooble', 'hacker_news')",
    );
    if (Number(newSourceTypes?.[0]?.count || 0) > 0) {
      throw new Error('Phase 6E created RSS, Jooble, or Hacker News sources; export or remove them before reverting this migration.');
    }
    const [extractUsage] = await queryInterface.sequelize.query(
      'SELECT COUNT(*) AS count FROM discovery_provider_usage WHERE extract_request_count > 0 OR extract_credits_used > 0 OR extract_credits_reserved > 0',
    );
    if (Number(extractUsage?.[0]?.count || 0) > 0) {
      throw new Error('Phase 6C recorded Tavily Extract usage; export those budget records before reverting this migration.');
    }

    const indexes = await queryInterface.showIndex('job_observations');
    for (const indexName of ['job_observations_submitter_seen_idx', 'job_observations_observation_key_uq']) {
      if (indexes.some((index) => index.name === indexName)) await queryInterface.removeIndex('job_observations', indexName);
    }
    const searchIndexes = await queryInterface.showIndex('discovery_search_results');
    if (searchIndexes.some((index) => index.name === 'discovery_search_results_ingestion_due_idx')) {
      await queryInterface.removeIndex('discovery_search_results', 'discovery_search_results_ingestion_due_idx');
    }

    for (const name of ['extract_credits_reserved', 'extract_credits_used', 'extract_request_count']) {
      await removeColumnIfPresent(queryInterface, 'discovery_provider_usage', name);
    }
    for (const name of ['observation_key', 'submitted_by_user_id', 'source_name', 'source_kind']) {
      await removeColumnIfPresent(queryInterface, 'job_observations', name);
    }
    await queryInterface.changeColumn('job_observations', 'source_id', {
      type: Sequelize.UUID,
      allowNull: false,
    });
    await queryInterface.changeColumn('job_observations', 'source_url', { type: Sequelize.STRING(1000), allowNull: false });
    for (const name of ['canonical_job_id', 'ingested_at', 'next_ingestion_at', 'last_ingestion_attempt_at', 'last_ingestion_error_code', 'ingestion_attempts', 'ingestion_status']) {
      await removeColumnIfPresent(queryInterface, 'discovery_search_results', name);
    }
    for (const name of ['retention_days', 'result_limit_per_run', 'request_limit_per_run', 'source_config']) {
      await removeColumnIfPresent(queryInterface, 'discovery_sources', name);
    }
    await queryInterface.changeColumn('discovery_sources', 'source_type', {
      type: Sequelize.ENUM('greenhouse', 'lever', 'ashby'), allowNull: false,
    });
  },
};
