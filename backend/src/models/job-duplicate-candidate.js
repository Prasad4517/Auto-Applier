'use strict';

module.exports = (sequelize, DataTypes) => {
  const JobDuplicateCandidate = sequelize.define('JobDuplicateCandidate', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    job_a_id: { type: DataTypes.UUID, allowNull: false },
    job_b_id: { type: DataTypes.UUID, allowNull: false },
    similarity_score: { type: DataTypes.DECIMAL(5, 4), allowNull: false },
    reason: { type: DataTypes.STRING(100), allowNull: false },
    status: {
      type: DataTypes.ENUM('pending', 'confirmed_same', 'confirmed_distinct'),
      allowNull: false,
      defaultValue: 'pending',
    },
    reviewed_by: { type: DataTypes.UUID, allowNull: true },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'job_duplicate_candidates',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'job_duplicate_pair_unique', unique: true, fields: ['job_a_id', 'job_b_id'] },
      { name: 'job_duplicate_status_created_idx', fields: ['status', 'created_at'] },
    ],
  });

  JobDuplicateCandidate.associate = ({ Job, User }) => {
    JobDuplicateCandidate.belongsTo(Job, { as: 'jobA', foreignKey: 'job_a_id' });
    JobDuplicateCandidate.belongsTo(Job, { as: 'jobB', foreignKey: 'job_b_id' });
    JobDuplicateCandidate.belongsTo(User, { as: 'reviewer', foreignKey: 'reviewed_by' });
  };

  return JobDuplicateCandidate;
};
