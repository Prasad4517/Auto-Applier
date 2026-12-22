'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoverySourceCheckpoint', {
  source_id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
  cursor: { type: DataTypes.TEXT, allowNull: true },
  last_success_at: { type: DataTypes.DATE, allowNull: true },
  next_run_at: { type: DataTypes.DATE, allowNull: true },
  failure_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  last_error_code: { type: DataTypes.STRING(64), allowNull: true },
  updated_at: { type: DataTypes.DATE, allowNull: false },
}, {
  tableName: 'discovery_source_checkpoints',
  timestamps: false,
  indexes: [{ name: 'discovery_source_checkpoints_due_idx', fields: ['next_run_at'] }],
});
