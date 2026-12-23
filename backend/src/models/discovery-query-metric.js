'use strict';

const { DISCOVERY_PROVIDER_TYPES } = require('../constants/discovery-constants');

module.exports = (sequelize, DataTypes) => {
  const DiscoveryQueryMetric = sequelize.define('DiscoveryQueryMetric', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    run_id: { type: DataTypes.UUID, allowNull: false },
    provider: { type: DataTypes.STRING(32), allowNull: false, validate: { isIn: [DISCOVERY_PROVIDER_TYPES] } },
    query_hash: { type: DataTypes.CHAR(64), allowNull: false },
    cohort_hash: { type: DataTypes.CHAR(64), allowNull: false },
    query_kind: { type: DataTypes.STRING(40), allowNull: false },
    priority_score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    priority_adjustment: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    priority_reason: {
      type: DataTypes.ENUM('new_query_exploration', 'insufficient_sample', 'productive_history', 'low_yield_history', 'steady_history', 'unadjusted'),
      allowNull: false,
      defaultValue: 'unadjusted',
    },
    queries_attempted: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    results_returned: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    failed_requests: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    extraction_attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    extraction_successes: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    verified_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    fresh_verified_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    email_application_jobs: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    duplicate_candidates: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    jobs_with_duplicate_candidate: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    rejected_results: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    evaluated_matches: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    relevant_matches: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    credits_consumed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  }, {
    tableName: 'discovery_query_metrics',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'discovery_query_metrics_run_group_uq', unique: true, fields: ['run_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind'] },
      { name: 'discovery_query_metrics_provider_kind_created_idx', fields: ['provider', 'query_kind', 'created_at'] },
      { name: 'discovery_query_metrics_group_created_idx', fields: ['query_hash', 'cohort_hash', 'created_at'] },
    ],
  });

  DiscoveryQueryMetric.associate = ({ DiscoveryRun }) => {
    DiscoveryQueryMetric.belongsTo(DiscoveryRun, { as: 'run', foreignKey: 'run_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return DiscoveryQueryMetric;
};
