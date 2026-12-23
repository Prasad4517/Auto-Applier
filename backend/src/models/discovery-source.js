'use strict';

const { DISCOVERY_SOURCE_TYPES } = require('../constants/discovery-constants');

module.exports = (sequelize, DataTypes) => {
  const DiscoverySource = sequelize.define('DiscoverySource', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    source_type: {
      type: DataTypes.ENUM(...DISCOVERY_SOURCE_TYPES),
      allowNull: false,
    },
    source_key: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    company_name: { type: DataTypes.STRING(255), allowNull: false },
    board_identifier: { type: DataTypes.STRING(128), allowNull: false },
    base_url: { type: DataTypes.STRING(1000), allowNull: false },
    source_config: { type: DataTypes.JSON, allowNull: true },
    country: { type: DataTypes.STRING(100), allowNull: true },
    permission_status: {
      type: DataTypes.ENUM('pending_review', 'approved', 'blocked'),
      allowNull: false,
      defaultValue: 'pending_review',
    },
    permission_reference: { type: DataTypes.STRING(1000), allowNull: true },
    discovery_origin: {
      type: DataTypes.ENUM('manual', 'tavily_search'),
      allowNull: false,
      defaultValue: 'manual',
    },
    discovered_from_search_result_id: { type: DataTypes.UUID, allowNull: true },
    board_validation_status: {
      type: DataTypes.ENUM('not_checked', 'valid', 'invalid', 'permission_required', 'failed'),
      allowNull: false,
      defaultValue: 'not_checked',
    },
    board_validated_at: { type: DataTypes.DATE, allowNull: true },
    board_validation_code: { type: DataTypes.STRING(64), allowNull: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    scan_interval_minutes: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 180 },
    request_limit_per_run: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
    result_limit_per_run: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 100 },
    retention_days: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 90 },
    last_scanned_at: { type: DataTypes.DATE, allowNull: true },
    last_error_code: { type: DataTypes.STRING(64), allowNull: true },
  }, {
    tableName: 'discovery_sources',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'discovery_sources_enabled_permission_idx', fields: ['enabled', 'permission_status'] },
      { name: 'discovery_sources_type_idx', fields: ['source_type'] },
      { name: 'discovery_sources_origin_validation_idx', fields: ['discovery_origin', 'board_validation_status'] },
    ],
  });

  DiscoverySource.associate = ({ DiscoverySourceCheckpoint, JobObservation, DiscoverySearchResult, DiscoveryRun }) => {
    DiscoverySource.hasOne(DiscoverySourceCheckpoint, { as: 'checkpoint', foreignKey: 'source_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    DiscoverySource.hasMany(JobObservation, { as: 'observations', foreignKey: 'source_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    DiscoverySource.belongsTo(DiscoverySearchResult, { as: 'discoveryResult', foreignKey: 'discovered_from_search_result_id', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
    DiscoverySource.hasMany(DiscoveryRun, { as: 'runs', foreignKey: 'source_id', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
  };

  return DiscoverySource;
};
