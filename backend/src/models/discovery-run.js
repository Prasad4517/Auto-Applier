'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoveryRun', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    allowNull: false,
    primaryKey: true,
  },
  run_type: { type: DataTypes.ENUM('manual', 'scheduled'), allowNull: false },
  status: { type: DataTypes.ENUM('running', 'succeeded', 'partial', 'failed'), allowNull: false },
  api_requests: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  results_seen: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  pages_processed: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  jobs_saved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  drives_saved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  error_code: { type: DataTypes.STRING(64), allowNull: true },
  started_at: { type: DataTypes.DATE, allowNull: false },
  finished_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'discovery_runs',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [{ name: 'discovery_runs_created_idx', fields: ['created_at'] }],
});
