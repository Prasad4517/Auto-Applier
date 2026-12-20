'use strict';

module.exports = (sequelize, DataTypes) => {
  const emptyArray = () => [];
  const JobMatch = sequelize.define('JobMatch', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    job_id: { type: DataTypes.UUID, allowNull: false },
    resume_id: { type: DataTypes.UUID, allowNull: false },
    match_score: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
    eligibility_status: {
      type: DataTypes.ENUM('eligible', 'partially_eligible', 'ineligible', 'unknown'),
      allowNull: false,
      defaultValue: 'unknown',
    },
    matched_skills: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    missing_skills: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    explanation: { type: DataTypes.TEXT, allowNull: true },
  }, {
    tableName: 'job_matches',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'job_matches_user_job_resume_unique', unique: true, fields: ['user_id', 'job_id', 'resume_id'] },
      { name: 'job_matches_user_created_idx', fields: ['user_id', 'created_at'] },
      { name: 'job_matches_job_created_idx', fields: ['job_id', 'created_at'] },
    ],
  });

  JobMatch.associate = ({ User, Job, Resume }) => {
    JobMatch.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    JobMatch.belongsTo(Job, { as: 'job', foreignKey: 'job_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    JobMatch.belongsTo(Resume, { as: 'resume', foreignKey: 'resume_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  };

  return JobMatch;
};
