'use strict';

const METRIC_COLUMNS = Object.freeze({
  provider: { type: 'string', length: 32, allowNull: true },
  source_id: { type: 'uuid', allowNull: true },
  queries_executed: { type: 'integer', allowNull: true },
  results_returned: { type: 'integer', allowNull: true },
  unique_jobs_discovered: { type: 'integer', allowNull: true },
  verified_jobs: { type: 'integer', allowNull: true },
  fresh_jobs: { type: 'integer', allowNull: true },
  email_application_jobs: { type: 'integer', allowNull: true },
  portal_application_jobs: { type: 'integer', allowNull: true },
  walkin_drives: { type: 'integer', allowNull: true },
  duplicate_candidates: { type: 'integer', allowNull: true },
  rejected_results: { type: 'integer', allowNull: true },
  provider_failures: { type: 'integer', allowNull: true },
  credits_consumed: { type: 'integer', allowNull: true },
  duration_ms: { type: 'integer', allowNull: true },
});

function definition(Sequelize, column) {
  if (column.type === 'string') return { type: Sequelize.STRING(column.length), allowNull: column.allowNull };
  if (column.type === 'uuid') {
    return {
      type: Sequelize.UUID,
      allowNull: column.allowNull,
      references: { model: 'discovery_sources', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    };
  }
  return { type: Sequelize.INTEGER.UNSIGNED, allowNull: column.allowNull };
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable('discovery_runs');
    for (const [name, config] of Object.entries(METRIC_COLUMNS)) {
      if (!columns[name]) await queryInterface.addColumn('discovery_runs', name, definition(Sequelize, config));
    }

    const indexes = await queryInterface.showIndex('discovery_runs');
    if (!indexes.some((index) => index.name === 'discovery_runs_provider_started_idx')) {
      await queryInterface.addIndex('discovery_runs', ['provider', 'started_at'], { name: 'discovery_runs_provider_started_idx' });
    }
    if (!indexes.some((index) => index.name === 'discovery_runs_source_started_idx')) {
      await queryInterface.addIndex('discovery_runs', ['source_id', 'started_at'], { name: 'discovery_runs_source_started_idx' });
    }
  },

  async down(queryInterface) {
    const indexes = await queryInterface.showIndex('discovery_runs');
    for (const name of ['discovery_runs_source_started_idx', 'discovery_runs_provider_started_idx']) {
      if (indexes.some((index) => index.name === name)) await queryInterface.removeIndex('discovery_runs', name);
    }
    const columns = await queryInterface.describeTable('discovery_runs');
    for (const name of Object.keys(METRIC_COLUMNS).reverse()) {
      if (columns[name]) await queryInterface.removeColumn('discovery_runs', name);
    }
  },
};
