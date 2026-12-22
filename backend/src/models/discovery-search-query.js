'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoverySearchQuery', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
  provider: { type: DataTypes.ENUM('tavily', 'brave'), allowNull: false },
  query_hash: { type: DataTypes.CHAR(64), allowNull: false },
  cohort_hash: { type: DataTypes.CHAR(64), allowNull: true },
  query_kind: { type: DataTypes.STRING(40), allowNull: false },
  priority_score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  status: { type: DataTypes.ENUM('running', 'succeeded', 'failed'), allowNull: false },
  attempt_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
  result_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  credits_consumed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  reservation_credits: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  last_error_code: { type: DataTypes.STRING(64), allowNull: true },
  last_executed_at: { type: DataTypes.DATE, allowNull: false },
  retry_after: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'discovery_search_queries',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'discovery_search_query_provider_hash_uq', unique: true, fields: ['provider', 'query_hash'] },
    { name: 'discovery_search_query_due_idx', fields: ['provider', 'last_executed_at', 'retry_after'] },
  ],
});
