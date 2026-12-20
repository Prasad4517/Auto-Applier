'use strict';

module.exports = (sequelize, DataTypes) => {
  const Resume = sequelize.define('Resume', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    original_filename: { type: DataTypes.STRING(255), allowNull: false },
    storage_key: { type: DataTypes.STRING(500), allowNull: false },
    file_type: { type: DataTypes.STRING(20), allowNull: false },
    file_size: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    parsed_text: { type: DataTypes.TEXT('long'), allowNull: true },
    extracted_data: { type: DataTypes.JSON, allowNull: true },
    parsing_status: {
      type: DataTypes.ENUM('pending', 'processing', 'review_required', 'completed', 'failed'),
      allowNull: false,
      defaultValue: 'pending',
    },
    processing_attempts: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    processing_started_at: { type: DataTypes.DATE, allowNull: true },
    next_attempt_at: { type: DataTypes.DATE, allowNull: true },
    processing_error_code: { type: DataTypes.STRING(64), allowNull: true },
    ai_processing_consent_at: { type: DataTypes.DATE, allowNull: true },
    malware_scan_status: {
      type: DataTypes.ENUM('pending', 'clean', 'infected', 'unavailable'),
      allowNull: false,
      defaultValue: 'pending',
    },
    is_primary: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  }, {
    tableName: 'resumes',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'resumes_storage_key_unique', unique: true, fields: ['storage_key'] },
      { name: 'resumes_id_user_unique', unique: true, fields: ['id', 'user_id'] },
      { name: 'resumes_user_primary_idx', fields: ['user_id', 'is_primary'] },
      { name: 'resumes_user_created_idx', fields: ['user_id', 'created_at'] },
      { name: 'resumes_status_retry_idx', fields: ['parsing_status', 'next_attempt_at', 'processing_started_at'] },
    ],
  });

  Resume.associate = ({ User, JobMatch, Application }) => {
    Resume.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    Resume.hasMany(JobMatch, { as: 'jobMatches', foreignKey: 'resume_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    Resume.hasMany(Application, { as: 'applications', foreignKey: 'resume_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  };

  return Resume;
};
