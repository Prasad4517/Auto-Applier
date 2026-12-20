'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { User, UserProfile, Resume, Job, WalkinDrive, JobMatch, Application, Notification, NotificationPreference } = require('../../models');
const { calculateMatch, matchesTerm } = require('./matching-service');
const { indiaToday } = require('./opportunity-validator');
const discoverySettings = require('../../config/discovery-settings');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertUuid(value, code, message) {
  if (!UUID_PATTERN.test(String(value || ''))) throw new AppError(400, code, message);
}

function freshSince() {
  return new Date(Date.now() - discoverySettings.staleAfterDays * 24 * 60 * 60 * 1000);
}

function todayUtcStart() {
  return new Date(`${indiaToday()}T00:00:00.000Z`);
}

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new AppError(400, 'INVALID_PAGINATION', 'Pagination values are invalid.');
  }
  return { page, limit, offset: (page - 1) * limit };
}

function scalarText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

async function candidateProfile(userId) {
  return UserProfile.findOne({ where: { user_id: userId } });
}

function formatJobMatch(job, profile) {
  const data = job.toJSON();
  const match = calculateMatch(profile, data, 'job');
  return { ...data, match };
}

function formatWalkinMatch(drive, profile) {
  const data = drive.toJSON();
  const match = calculateMatch(profile, data, 'walkin');
  return { ...data, match };
}

function isVisibleMatch(match) {
  return match.eligibility_status !== 'ineligible' && match.match_score !== null && match.match_score >= 35;
}

async function listJobs(userId, query) {
  const profile = await candidateProfile(userId);
  if (!profile) return { jobs: [], page: 1, limit: 20, total: 0, profileRequired: true };
  const { page, limit, offset } = parsePagination(query);
  const where = {
    job_status: 'active',
    application_method: 'email',
    verification_status: 'verified_from_source',
    hr_email: { [Op.ne]: null },
    last_verified_at: { [Op.gte]: freshSince() },
    [Op.and]: [{ [Op.or]: [{ application_deadline: null }, { application_deadline: { [Op.gte]: todayUtcStart() } }] }],
  };
  const search = scalarText(query.q);
  if (search) {
    if (search.length > 100) throw new AppError(400, 'SEARCH_TOO_LONG', 'The search phrase is too long.');
    where[Op.and].push({ [Op.or]: [
      { title: { [Op.like]: `%${search}%` } },
      { company_name: { [Op.like]: `%${search}%` } },
      { city: { [Op.like]: `%${search}%` } },
      { state: { [Op.like]: `%${search}%` } },
    ] });
  }
  const { count, rows } = await Job.findAndCountAll({
    where,
    order: [['posted_at', 'DESC'], ['created_at', 'DESC']],
    limit,
    offset,
  });
  const jobs = rows.map((job) => formatJobMatch(job, profile)).filter(({ match }) => isVisibleMatch(match));
  return { jobs, page, limit, total: count, profileRequired: false };
}

async function getJob(userId, jobId) {
  assertUuid(jobId, 'INVALID_JOB_ID', 'The job identifier is invalid.');
  const profile = await candidateProfile(userId);
  if (!profile) throw new AppError(409, 'PROFILE_REQUIRED', 'Add a confirmed candidate profile before viewing job matches.');
  const job = await Job.findOne({
    where: {
      id: jobId,
      job_status: 'active',
      application_method: 'email',
      hr_email: { [Op.ne]: null },
      verification_status: 'verified_from_source',
      last_verified_at: { [Op.gte]: freshSince() },
      [Op.or]: [{ application_deadline: null }, { application_deadline: { [Op.gte]: todayUtcStart() } }],
    },
  });
  if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'This job could not be found.');
  return formatJobMatch(job, profile);
}

async function listWalkinDrives(userId, query) {
  const profile = await candidateProfile(userId);
  if (!profile) return { drives: [], page: 1, limit: 20, total: 0, profileRequired: true };
  const { page, limit, offset } = parsePagination(query);
  const where = {
    drive_status: { [Op.in]: ['upcoming', 'unknown'] },
    verification_status: { [Op.ne]: 'suspicious' },
    [Op.and]: [{ [Op.or]: [{ drive_date: null }, { drive_date: { [Op.gte]: indiaToday() } }] }],
  };
  const search = scalarText(query.q);
  if (search) {
    if (search.length > 100) throw new AppError(400, 'SEARCH_TOO_LONG', 'The search phrase is too long.');
    where[Op.and].push({ [Op.or]: [
      { job_title: { [Op.like]: `%${search}%` } },
      { company_name: { [Op.like]: `%${search}%` } },
      { city: { [Op.like]: `%${search}%` } },
      { state: { [Op.like]: `%${search}%` } },
    ] });
  }
  const { count, rows } = await WalkinDrive.findAndCountAll({
    where,
    order: [['drive_date', 'ASC'], ['created_at', 'DESC']],
    limit,
    offset,
  });
  const drives = rows.map((drive) => formatWalkinMatch(drive, profile)).filter(({ match }) => isVisibleMatch(match));
  return { drives, page, limit, total: count, profileRequired: false };
}

async function getWalkinDrive(userId, driveId) {
  assertUuid(driveId, 'INVALID_WALKIN_ID', 'The walk-in drive identifier is invalid.');
  const profile = await candidateProfile(userId);
  if (!profile) throw new AppError(409, 'PROFILE_REQUIRED', 'Add a confirmed candidate profile before viewing drive matches.');
  const drive = await WalkinDrive.findOne({
    where: {
      id: driveId,
      drive_status: { [Op.notIn]: ['cancelled', 'expired'] },
      [Op.or]: [{ drive_date: null }, { drive_date: { [Op.gte]: indiaToday() } }],
    },
  });
  if (!drive) throw new AppError(404, 'WALKIN_NOT_FOUND', 'This walk-in drive could not be found.');
  return formatWalkinMatch(drive, profile);
}

function profileSkills(profile) {
  let list = Array.isArray(profile.skills) ? profile.skills : [];
  if (!list.length && typeof profile.skills === 'string') {
    try { list = JSON.parse(profile.skills); } catch { list = []; }
  }
  return list.map((item) => typeof item === 'string' ? item : item?.name || item?.skill || '').filter(Boolean);
}

function generateApplicationDraft(user, profile, job) {
  const skills = profileSkills(profile);
  const matchedSkills = (Array.isArray(job.required_skills) ? job.required_skills : [])
    .filter((required) => skills.some((candidate) => matchesTerm(candidate, required)));
  const name = scalarText(profile.full_name) || user.name;
  const experience = Number.isInteger(profile.total_experience_months)
    ? `${Math.floor(profile.total_experience_months / 12)} years${profile.total_experience_months % 12 ? ` and ${profile.total_experience_months % 12} months` : ''}`
    : null;
  const subject = `Application for ${job.title} at ${job.company_name}`;
  const body = [
    'Dear Hiring Team,',
    '',
    `I am writing to apply for the ${job.title} position at ${job.company_name}.`,
    experience ? `My confirmed profile includes ${experience} of experience.` : '',
    matchedSkills.length > 0 ? `My relevant confirmed skills include ${matchedSkills.join(', ')}.` : '',
    '',
    'I have attached my resume for your consideration. I would welcome the opportunity to discuss how my background fits this role.',
    '',
    'Thank you for your time.',
    '',
    `Best regards,\n${name}`,
  ].filter((line) => line !== undefined).join('\n');
  return { subject, body };
}

async function createApplicationDraft(userId, jobId) {
  assertUuid(jobId, 'INVALID_JOB_ID', 'The job identifier is invalid.');
  const job = await Job.findOne({
    where: {
      id: jobId,
      job_status: 'active',
      application_method: 'email',
      verification_status: 'verified_from_source',
      hr_email: { [Op.ne]: null },
      email_application_evidence: { [Op.ne]: null },
      last_verified_at: { [Op.gte]: freshSince() },
    },
  });
  if (!job) throw new AppError(409, 'JOB_NOT_READY_FOR_EMAIL_APPLICATION', 'This job does not have a verified application email and active source.');
  if (job.application_deadline && new Date(job.application_deadline).toISOString().slice(0, 10) < indiaToday()) {
    throw new AppError(409, 'JOB_EXPIRED', 'The application deadline has passed.');
  }

  const profile = await candidateProfile(userId);
  if (!profile) throw new AppError(409, 'PROFILE_REQUIRED', 'Save a confirmed candidate profile before preparing an application.');
  const resume = await Resume.findOne({ where: { user_id: userId, is_primary: true } });
  if (!resume) throw new AppError(409, 'PRIMARY_RESUME_REQUIRED', 'Choose a confirmed primary resume before preparing an application.');
  const existing = await Application.findOne({ where: { user_id: userId, job_id: job.id } });
  if (existing) {
    if (existing.status === 'draft' && existing.draft_body) return existing;
    throw new AppError(409, 'APPLICATION_ALREADY_EXISTS', 'An application record already exists for this job.');
  }
  const user = await User.findByPk(userId, { attributes: ['id', 'name'] });
  const draft = generateApplicationDraft(user || { id: userId, name: 'Candidate' }, profile, job);
  try {
    return await Application.create({
      user_id: userId,
      job_id: job.id,
      resume_id: resume.id,
      status: 'draft',
      application_method: 'email',
      external_application_url: job.source_url,
      notes: `Application email explicitly requested by source: ${job.email_application_evidence}`.slice(0, 5000),
      draft_subject: draft.subject.slice(0, 255),
      draft_body: draft.body,
      drafted_at: new Date(),
    });
  } catch (error) {
    if (error.name !== 'SequelizeUniqueConstraintError') throw error;
    const raced = await Application.findOne({ where: { user_id: userId, job_id: job.id } });
    if (raced?.status === 'draft' && raced.draft_body) return raced;
    throw new AppError(409, 'APPLICATION_ALREADY_EXISTS', 'An application record already exists for this job.');
  }
}

async function listApplications(userId) {
  return Application.findAll({
    where: { user_id: userId },
    include: [{ model: Job, as: 'job' }],
    order: [['created_at', 'DESC']],
    limit: 100,
  });
}

async function markApplicationSent(userId, applicationId) {
  assertUuid(applicationId, 'INVALID_APPLICATION_ID', 'The application identifier is invalid.');
  const application = await Application.findOne({ where: { id: applicationId, user_id: userId } });
  if (!application) throw new AppError(404, 'APPLICATION_NOT_FOUND', 'The application could not be found.');
  if (application.status !== 'draft' || !application.draft_body) {
    throw new AppError(409, 'APPLICATION_NOT_DRAFT', 'Only an unsent application draft can be marked as sent.');
  }
  await application.update({
    status: 'applied',
    applied_at: new Date(),
    user_approved_at: new Date(),
    notes: `${application.notes || ''}\nCandidate marked this application as sent from their email client.`.trim().slice(0, 5000),
  });
  return application;
}

async function listNotifications(userId) {
  return Notification.findAll({
    where: { user_id: userId },
    order: [['created_at', 'DESC']],
    limit: 100,
  });
}

async function markNotificationRead(userId, notificationId) {
  assertUuid(notificationId, 'INVALID_NOTIFICATION_ID', 'The notification identifier is invalid.');
  const notification = await Notification.findOne({ where: { id: notificationId, user_id: userId } });
  if (!notification) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'The notification could not be found.');
  if (!notification.is_read) await notification.update({ is_read: true, read_at: new Date() });
  return notification;
}

async function getNotificationPreferences(userId) {
  const [preference] = await NotificationPreference.findOrCreate({
    where: { user_id: userId },
    defaults: { user_id: userId },
  });
  return preference;
}

async function updateNotificationPreferences(userId, body) {
  const allowed = ['in_app_enabled', 'email_enabled', 'new_job_alerts', 'walkin_alerts', 'application_alerts'];
  const keys = Object.keys(body || {});
  if (keys.length === 0 || keys.some((key) => !allowed.includes(key) || typeof body[key] !== 'boolean')) {
    throw new AppError(400, 'INVALID_NOTIFICATION_PREFERENCES', 'Provide one or more valid boolean notification preferences.');
  }
  const [preference] = await NotificationPreference.findOrCreate({
    where: { user_id: userId },
    defaults: { user_id: userId },
  });
  await preference.update(Object.fromEntries(keys.map((key) => [key, body[key]])));
  return preference;
}

module.exports = {
  createApplicationDraft,
  getJob,
  getWalkinDrive,
  getNotificationPreferences,
  listApplications,
  listJobs,
  listNotifications,
  listWalkinDrives,
  markApplicationSent,
  markNotificationRead,
  updateNotificationPreferences,
};
