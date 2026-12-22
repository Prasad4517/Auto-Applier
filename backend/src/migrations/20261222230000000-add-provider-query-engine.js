'use strict';

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => String(typeof table === 'string' ? table : table?.tableName).toLowerCase() === expectedName.toLowerCase());
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) await queryInterface.addIndex(tableName, fields, options);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableOptions = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };

    if (!(await tableExists(queryInterface, 'discovery_provider_usage'))) {
      await queryInterface.createTable('discovery_provider_usage', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        provider: { type: Sequelize.ENUM('tavily', 'brave'), allowNull: false },
        usage_month: { type: Sequelize.DATEONLY, allowNull: false },
        request_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        credits_used: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        credits_reserved: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        provider_reported_usage: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        provider_reported_limit: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        account_reported_usage: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        account_reported_limit: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        usage_snapshot: { type: Sequelize.JSON, allowNull: true },
        usage_snapshot_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_provider_usage', ['provider', 'usage_month'], { name: 'discovery_provider_usage_month_unique', unique: true });

    if (!(await tableExists(queryInterface, 'discovery_search_queries'))) {
      await queryInterface.createTable('discovery_search_queries', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        provider: { type: Sequelize.ENUM('tavily', 'brave'), allowNull: false },
        query_hash: { type: Sequelize.CHAR(64), allowNull: false },
        cohort_hash: { type: Sequelize.CHAR(64), allowNull: true },
        query_kind: { type: Sequelize.STRING(40), allowNull: false },
        priority_score: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        status: { type: Sequelize.ENUM('running', 'succeeded', 'failed'), allowNull: false },
        attempt_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
        result_count: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        credits_consumed: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        reservation_credits: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
        last_error_code: { type: Sequelize.STRING(64), allowNull: true },
        last_executed_at: { type: Sequelize.DATE, allowNull: false },
        retry_after: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_search_queries', ['provider', 'query_hash'], { name: 'discovery_search_query_provider_hash_uq', unique: true });
    await ensureIndex(queryInterface, 'discovery_search_queries', ['provider', 'last_executed_at', 'retry_after'], { name: 'discovery_search_query_due_idx' });

    if (!(await tableExists(queryInterface, 'discovery_search_results'))) {
      await queryInterface.createTable('discovery_search_results', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        provider: { type: Sequelize.ENUM('tavily'), allowNull: false, defaultValue: 'tavily' },
        url_hash: { type: Sequelize.CHAR(64), allowNull: false },
        result_url: { type: Sequelize.STRING(2048), allowNull: false },
        title: { type: Sequelize.STRING(500), allowNull: false },
        source_host: { type: Sequelize.STRING(253), allowNull: false },
        result_type: { type: Sequelize.ENUM('job_posting', 'career_page', 'ats_board', 'unknown'), allowNull: false, defaultValue: 'unknown' },
        query_hash: { type: Sequelize.CHAR(64), allowNull: false },
        provider_rank: { type: Sequelize.INTEGER.UNSIGNED, allowNull: true },
        relevance_score: { type: Sequelize.DECIMAL(8, 6), allowNull: true },
        published_at: { type: Sequelize.DATE, allowNull: true },
        first_seen_at: { type: Sequelize.DATE, allowNull: false },
        last_seen_at: { type: Sequelize.DATE, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'discovery_search_results', ['provider', 'url_hash'], { name: 'discovery_search_result_provider_url_uq', unique: true });
    await ensureIndex(queryInterface, 'discovery_search_results', ['result_type', 'last_seen_at'], { name: 'discovery_search_result_type_seen_idx' });
    await ensureIndex(queryInterface, 'discovery_search_results', ['query_hash'], { name: 'discovery_search_result_query_idx' });
  },

  async down(queryInterface) {
    for (const table of ['discovery_search_results', 'discovery_search_queries', 'discovery_provider_usage']) {
      if (await tableExists(queryInterface, table)) await queryInterface.dropTable(table);
    }
  },
};
