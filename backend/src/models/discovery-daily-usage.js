'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoveryDailyUsage', {
  usage_date: { type: DataTypes.DATEONLY, allowNull: false, primaryKey: true },
  requests_used: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  updated_at: { type: DataTypes.DATE, allowNull: false },
}, {
  tableName: 'discovery_daily_usage',
  timestamps: false,
});
