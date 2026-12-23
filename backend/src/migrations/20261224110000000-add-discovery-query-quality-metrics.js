'use strict';

const RUN_METRIC_COLUMNS = Object.freeze({
  failed_requests: 'integer',
  extraction_attempts: 'integer',
  extraction_successes: 'integer',
  jobs_with_duplicate_candidate: 'integer',
  evaluated_matches: 'integer',
  relevant_matches: 'integer',
});

const QUERY_METRIC_COLUMNS = Object.freeze({
  priority_score: 'integer',
  priority_adjustment: 'integer',
  priority_reason: 'enum',
  queries_attempted: 'integer',
  results_returned: 'integer',
  failed_requests: 'integer',
  extraction_attempts: 'integer',
  extraction_successes: 'integer',
  verified_jobs: 'integer',
  fresh_verified_jobs: 'integer',
  email_application_jobs: 'integer',
  duplicate_candidates: 'integer',
  jobs_with_duplicate_candidate: 'integer',
  rejected_results: 'integer',
  evaluated_matches: 'integer',
  relevant_matches: 'integer',
  credits_consumed: 'integer',
});

function integer(Sequelize) {
  return { type: Sequelize.INTEGER.UNSIGNED, allowNull: true };
}

function queryInteger(Sequelize, name) {
  if (name === 'priority_adjustment') return { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 };
  if (name === 'priority_score') return { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 };
  return { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 };
}

async function ensureIndex(queryInterface, table, fields, name, unique = false) {
  const indexes = await queryInterface.showIndex(table);
  if (!indexes.some((index) => index.name === name)) await queryInterface.addIndex(table, fields, { name, unique });
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const runColumns = await queryInterface.describeTable('discovery_runs');
    for (const name of Object.keys(RUN_METRIC_COLUMNS)) {
      if (!runColumns[name]) await queryInterface.addColumn('discovery_runs', name, integer(Sequelize));
    }

    const tables = (await queryInterface.showAllTables()).map((entry) => String(typeof entry === 'string' ? entry : entry?.tableName).toLowerCase());
    const tableOptions = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };
    if (!tables.includes('discovery_query_metrics')) {
      const columns = {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        run_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'discovery_runs', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        provider: { type: Sequelize.STRING(32), allowNull: false },
        query_hash: { type: Sequelize.CHAR(64), allowNull: false },
        cohort_hash: { type: Sequelize.CHAR(64), allowNull: false },
        query_kind: { type: Sequelize.STRING(40), allowNull: false },
        priority_score: queryInteger(Sequelize, 'priority_score'),
        priority_adjustment: queryInteger(Sequelize, 'priority_adjustment'),
        priority_reason: { type: Sequelize.ENUM('new_query_exploration', 'insufficient_sample', 'productive_history', 'low_yield_history', 'steady_history', 'unadjusted'), allowNull: false, defaultValue: 'unadjusted' },
        ...Object.fromEntries(Object.keys(QUERY_METRIC_COLUMNS).filter((name) => !['priority_score', 'priority_adjustment', 'priority_reason'].includes(name)).map((name) => [name, queryInteger(Sequelize, name)])),
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      };
      await queryInterface.createTable('discovery_query_metrics', columns, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_query_metrics', ['run_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind'], 'discovery_query_metrics_run_group_uq', true);
    await ensureIndex(queryInterface, 'discovery_query_metrics', ['provider', 'query_kind', 'created_at'], 'discovery_query_metrics_provider_kind_created_idx');
    await ensureIndex(queryInterface, 'discovery_query_metrics', ['query_hash', 'cohort_hash', 'created_at'], 'discovery_query_metrics_group_created_idx');

    if (!tables.includes('discovery_search_result_queries')) {
      await queryInterface.createTable('discovery_search_result_queries', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        search_result_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'discovery_search_results', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        provider: { type: Sequelize.STRING(32), allowNull: false },
        query_hash: { type: Sequelize.CHAR(64), allowNull: false },
        cohort_hash: { type: Sequelize.CHAR(64), allowNull: false },
        query_kind: { type: Sequelize.STRING(40), allowNull: false },
        first_seen_at: { type: Sequelize.DATE, allowNull: false },
        last_seen_at: { type: Sequelize.DATE, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_search_result_queries', ['search_result_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind'], 'discovery_search_result_query_group_uq', true);
    await ensureIndex(queryInterface, 'discovery_search_result_queries', ['provider', 'query_hash', 'cohort_hash'], 'discovery_search_result_query_group_idx');
  },

  async down(queryInterface) {
    const tables = (await queryInterface.showAllTables()).map((entry) => String(typeof entry === 'string' ? entry : entry?.tableName).toLowerCase());
    if (tables.includes('discovery_search_result_queries')) await queryInterface.dropTable('discovery_search_result_queries');
    if (tables.includes('discovery_query_metrics')) await queryInterface.dropTable('discovery_query_metrics');
    const columns = await queryInterface.describeTable('discovery_runs');
    for (const name of Object.keys(RUN_METRIC_COLUMNS).reverse()) {
      if (columns[name]) await queryInterface.removeColumn('discovery_runs', name);
    }
  },
};
