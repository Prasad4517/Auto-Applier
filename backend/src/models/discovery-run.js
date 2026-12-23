'use strict';

const { DISCOVERY_PROVIDER_TYPES } = require('../constants/discovery-constants');

module.exports = (sequelize, DataTypes) => {
  const DiscoveryRun = sequelize.define('DiscoveryRun', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    provider: { type: DataTypes.STRING(32), allowNull: true, validate: { isIn: [DISCOVERY_PROVIDER_TYPES] } },
    source_id: { type: DataTypes.UUID, allowNull: true },
    run_type: { type: DataTypes.ENUM('manual', 'scheduled'), allowNull: false },
    status: { type: DataTypes.ENUM('running', 'succeeded', 'partial', 'failed'), allowNull: false },
    api_requests: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    results_seen: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    pages_processed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    jobs_saved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    drives_saved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    queries_executed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    results_returned: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    unique_jobs_discovered: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    verified_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    fresh_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    email_application_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    portal_application_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    walkin_drives: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    duplicate_candidates: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    rejected_results: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    provider_failures: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    failed_requests: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    credits_consumed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    extraction_attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    extraction_successes: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    jobs_with_duplicate_candidate: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    evaluated_matches: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    relevant_matches: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    duration_ms: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    error_code: { type: DataTypes.STRING(64), allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: false },
    finished_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'discovery_runs',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'discovery_runs_created_idx', fields: ['created_at'] },
      { name: 'discovery_runs_provider_started_idx', fields: ['provider', 'started_at'] },
      { name: 'discovery_runs_source_started_idx', fields: ['source_id', 'started_at'] },
    ],
  });

  DiscoveryRun.associate = ({ DiscoverySource, DiscoveryQueryMetric }) => {
    DiscoveryRun.belongsTo(DiscoverySource, { as: 'source', foreignKey: 'source_id', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
    DiscoveryRun.hasMany(DiscoveryQueryMetric, { as: 'queryMetrics', foreignKey: 'run_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return DiscoveryRun;
};
