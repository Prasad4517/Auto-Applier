'use strict';

module.exports = (sequelize, DataTypes) => {
  const Application = sequelize.define('Application', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    job_id: { type: DataTypes.UUID, allowNull: false },
    resume_id: { type: DataTypes.UUID, allowNull: false },
    status: {
      type: DataTypes.ENUM(
        'draft',
        'pending_approval',
        'applied',
        'assessment',
        'interview',
        'rejected',
        'offer',
        'withdrawn',
      ),
      allowNull: false,
      defaultValue: 'draft',
    },
    application_method: {
      type: DataTypes.ENUM('email', 'website', 'referral', 'manual'),
      allowNull: false,
      defaultValue: 'manual',
    },
    applied_at: { type: DataTypes.DATE, allowNull: true },
    external_application_url: { type: DataTypes.STRING(1000), allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    draft_subject: { type: DataTypes.STRING(255), allowNull: true },
    draft_body: { type: DataTypes.TEXT, allowNull: true },
    drafted_at: { type: DataTypes.DATE, allowNull: true },
    user_approved_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'applications',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { unique: true, name: 'applications_id_user_unique', fields: ['id', 'user_id'] },
      { unique: true, name: 'applications_user_job_unique', fields: ['user_id', 'job_id'] },
      { name: 'applications_user_status_created_idx', fields: ['user_id', 'status', 'created_at'] },
      { name: 'applications_job_status_idx', fields: ['job_id', 'status'] },
    ],
  });

  Application.associate = ({ User, Job, Resume, ApplicationOutbox }) => {
    Application.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    Application.belongsTo(Job, { as: 'job', foreignKey: 'job_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    Application.belongsTo(Resume, { as: 'resume', foreignKey: 'resume_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    Application.hasMany(ApplicationOutbox, { as: 'outbox', foreignKey: 'application_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return Application;
};
