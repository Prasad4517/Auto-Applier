'use strict';

module.exports = (sequelize, DataTypes) => {
  const JobObservation = sequelize.define('JobObservation', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    job_id: { type: DataTypes.UUID, allowNull: false },
    source_id: { type: DataTypes.UUID, allowNull: false },
    source_job_id: { type: DataTypes.STRING(255), allowNull: false },
    source_url: { type: DataTypes.STRING(1000), allowNull: false },
    first_seen_at: { type: DataTypes.DATE, allowNull: false },
    last_seen_at: { type: DataTypes.DATE, allowNull: false },
    source_posted_at: { type: DataTypes.DATE, allowNull: true },
    posted_at_precision: {
      type: DataTypes.ENUM('timestamp', 'day', 'unknown'),
      allowNull: false,
      defaultValue: 'unknown',
    },
    content_hash: { type: DataTypes.CHAR(64), allowNull: false },
    evidence: { type: DataTypes.JSON, allowNull: true },
  }, {
    tableName: 'job_observations',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'job_observations_source_job_unique', unique: true, fields: ['source_id', 'source_job_id'] },
      { name: 'job_observations_job_last_seen_idx', fields: ['job_id', 'last_seen_at'] },
    ],
  });

  JobObservation.associate = ({ Job, DiscoverySource }) => {
    JobObservation.belongsTo(Job, { as: 'job', foreignKey: 'job_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    JobObservation.belongsTo(DiscoverySource, { as: 'source', foreignKey: 'source_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  };

  return JobObservation;
};
