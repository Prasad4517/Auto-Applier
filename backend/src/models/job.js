'use strict';

module.exports = (sequelize, DataTypes) => {
  const Job = sequelize.define('Job', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    title: { type: DataTypes.STRING(255), allowNull: false },
    company_name: { type: DataTypes.STRING(255), allowNull: false },
    description: { type: DataTypes.TEXT('long'), allowNull: true },
    requirements: { type: DataTypes.JSON, allowNull: true },
    responsibilities: { type: DataTypes.JSON, allowNull: true },
    required_skills: { type: DataTypes.JSON, allowNull: true },
    preferred_skills: { type: DataTypes.JSON, allowNull: true },
    experience_min_months: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    experience_max_months: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    experience_min_is_strict: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    experience_max_is_strict: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    salary_min: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    salary_max: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    salary_currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'INR' },
    employment_type: { type: DataTypes.STRING(50), allowNull: true },
    work_mode: { type: DataTypes.STRING(30), allowNull: true },
    city: { type: DataTypes.STRING(100), allowNull: true },
    state: { type: DataTypes.STRING(100), allowNull: true },
    country: { type: DataTypes.STRING(100), allowNull: true },
    source_name: { type: DataTypes.STRING(100), allowNull: false },
    source_job_id: { type: DataTypes.STRING(255), allowNull: true },
    requisition_id: { type: DataTypes.STRING(255), allowNull: true },
    source_url: { type: DataTypes.STRING(1000), allowNull: true },
    source_urls: { type: DataTypes.JSON, allowNull: true },
    fingerprint: { type: DataTypes.CHAR(64), allowNull: true },
    application_method: {
      type: DataTypes.ENUM('email', 'website', 'unknown'),
      allowNull: false,
      defaultValue: 'unknown',
    },
    hr_email: { type: DataTypes.STRING(254), allowNull: true },
    email_application_evidence: { type: DataTypes.TEXT, allowNull: true },
    application_url: { type: DataTypes.STRING(1000), allowNull: true },
    salary_text: { type: DataTypes.STRING(255), allowNull: true },
    joining_preference: { type: DataTypes.STRING(100), allowNull: true },
    verification_status: {
      type: DataTypes.ENUM('verified_from_source', 'pending_review', 'unverified', 'suspicious'),
      allowNull: false,
      defaultValue: 'pending_review',
    },
    field_evidence: { type: DataTypes.JSON, allowNull: true },
    risk_status: {
      type: DataTypes.ENUM('clear', 'review_required', 'blocked'),
      allowNull: false,
      defaultValue: 'review_required',
    },
    risk_flags: { type: DataTypes.JSON, allowNull: true, defaultValue: [] },
    posted_at: { type: DataTypes.DATE, allowNull: true },
    posted_at_precision: {
      type: DataTypes.ENUM('timestamp', 'day', 'unknown'),
      allowNull: false,
      defaultValue: 'unknown',
    },
    first_seen_at: { type: DataTypes.DATE, allowNull: true },
    passing_years: { type: DataTypes.JSON, allowNull: true },
    graduation_years_are_strict: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    application_deadline: { type: DataTypes.DATE, allowNull: true },
    last_seen_at: { type: DataTypes.DATE, allowNull: true },
    last_verified_at: { type: DataTypes.DATE, allowNull: true },
    job_status: {
      type: DataTypes.ENUM('active', 'expired', 'closed'),
      allowNull: false,
      defaultValue: 'active',
    },
  }, {
    tableName: 'jobs',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'jobs_source_external_id_unique', unique: true, fields: ['source_name', 'source_job_id'] },
      { name: 'jobs_title_idx', fields: ['title'] },
      { name: 'jobs_company_idx', fields: ['company_name'] },
      { name: 'jobs_city_idx', fields: ['city'] },
      { name: 'jobs_status_posted_idx', fields: ['job_status', 'posted_at'] },
      { name: 'jobs_fingerprint_idx', fields: ['fingerprint'] },
      { name: 'jobs_email_verification_idx', fields: ['application_method', 'verification_status', 'job_status'] },
    ],
  });

  Job.associate = ({ JobMatch, Application, JobObservation, JobDuplicateCandidate }) => {
    Job.hasMany(JobMatch, { as: 'jobMatches', foreignKey: 'job_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    Job.hasMany(Application, { as: 'applications', foreignKey: 'job_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    Job.hasMany(JobObservation, { as: 'observations', foreignKey: 'job_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    Job.hasMany(JobDuplicateCandidate, { as: 'duplicateCandidatesA', foreignKey: 'job_a_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    Job.hasMany(JobDuplicateCandidate, { as: 'duplicateCandidatesB', foreignKey: 'job_b_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return Job;
};
