'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoveryProviderUsage', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
  provider: { type: DataTypes.ENUM('tavily', 'brave'), allowNull: false },
  usage_month: { type: DataTypes.DATEONLY, allowNull: false },
  request_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  credits_used: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  credits_reserved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  extract_request_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  extract_credits_used: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  extract_credits_reserved: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  provider_reported_usage: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  provider_reported_limit: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  account_reported_usage: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  account_reported_limit: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  usage_snapshot: { type: DataTypes.JSON, allowNull: true },
  usage_snapshot_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'discovery_provider_usage',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'discovery_provider_usage_month_unique', unique: true, fields: ['provider', 'usage_month'] },
  ],
});
