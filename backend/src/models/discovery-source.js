'use strict';

module.exports = (sequelize, DataTypes) => {
  const DiscoverySource = sequelize.define('DiscoverySource', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    source_type: {
      type: DataTypes.ENUM('greenhouse', 'lever', 'ashby'),
      allowNull: false,
    },
    source_key: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    company_name: { type: DataTypes.STRING(255), allowNull: false },
    board_identifier: { type: DataTypes.STRING(128), allowNull: false },
    base_url: { type: DataTypes.STRING(1000), allowNull: false },
    country: { type: DataTypes.STRING(100), allowNull: true },
    permission_status: {
      type: DataTypes.ENUM('pending_review', 'approved', 'blocked'),
      allowNull: false,
      defaultValue: 'pending_review',
    },
    permission_reference: { type: DataTypes.STRING(1000), allowNull: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    scan_interval_minutes: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 180 },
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
    ],
  });

  DiscoverySource.associate = ({ DiscoverySourceCheckpoint, JobObservation }) => {
    DiscoverySource.hasOne(DiscoverySourceCheckpoint, { as: 'checkpoint', foreignKey: 'source_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    DiscoverySource.hasMany(JobObservation, { as: 'observations', foreignKey: 'source_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  };

  return DiscoverySource;
};
