'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { UserProfile, Job, JobDuplicateCandidate, WalkinDrive, Application, Notification, NotificationPreference } = require('../../models');
const { calculateMatch } = require('./matching-service');
const { indiaToday } = require('./opportunity-validator');
const discoverySettings = require('../../config/discovery-settings');
const { classifyFreshness } = require('./freshness');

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
  return {
    ...data,
    risk_status: data.risk_status || 'review_required',
    risk_flags: Array.isArray(data.risk_flags) ? data.risk_flags : [],
    freshness: classifyFreshness(data.posted_at, data.posted_at_precision, new Date(), discoverySettings.freshHours, discoverySettings.recentDays),
    match,
  };
}

async function addPendingDuplicateFlags(jobs) {
  if (jobs.length === 0) return jobs;
  const ids = jobs.map((job) => job.id);
  const candidates = await JobDuplicateCandidate.findAll({
    where: { status: { [Op.in]: ['pending', 'confirmed_same'] }, [Op.or]: [{ job_a_id: { [Op.in]: ids } }, { job_b_id: { [Op.in]: ids } }] },
    attributes: ['job_a_id', 'job_b_id', 'status'],
  });
  const duplicateStatus = new Map();
  for (const candidate of candidates) {
    for (const id of [candidate.job_a_id, candidate.job_b_id]) {
      if (candidate.status === 'pending' || !duplicateStatus.has(id)) duplicateStatus.set(id, candidate.status);
    }
  }
  return jobs.map((job) => ({
    ...job,
    possible_duplicate: duplicateStatus.get(job.id) === 'pending',
    confirmed_duplicate: duplicateStatus.get(job.id) === 'confirmed_same',
  }));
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
    verification_status: 'verified_from_source',
    application_method: { [Op.in]: ['email', 'website'] },
    last_verified_at: { [Op.gte]: freshSince() },
    [Op.and]: [{ [Op.or]: [{ application_deadline: null }, { application_deadline: { [Op.gte]: todayUtcStart() } }] }],
  };
  const applicationMethod = scalarText(query.applicationMethod || 'all').toLowerCase();
  if (!['all', 'email', 'website'].includes(applicationMethod)) {
    throw new AppError(400, 'INVALID_APPLICATION_METHOD', 'Application method must be all, email, or website.');
  }
  if (applicationMethod !== 'all') where.application_method = applicationMethod;
  if (applicationMethod === 'email') where.hr_email = { [Op.ne]: null };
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
  const jobs = await addPendingDuplicateFlags(rows.map((job) => formatJobMatch(job, profile)).filter(({ match }) => isVisibleMatch(match)));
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
      application_method: { [Op.in]: ['email', 'website'] },
      verification_status: 'verified_from_source',
      last_verified_at: { [Op.gte]: freshSince() },
      [Op.or]: [{ application_deadline: null }, { application_deadline: { [Op.gte]: todayUtcStart() } }],
    },
  });
  if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'This job could not be found.');
  const [formatted] = await addPendingDuplicateFlags([formatJobMatch(job, profile)]);
  return formatted;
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

async function createApplicationDraft(userId, jobId) {
  void userId;
  void jobId;
  throw new AppError(409, 'GMAIL_CONNECTION_REQUIRED', 'Connect Gmail and separately enable automatic application sending before Auto-Applier can generate or send an HR application email.');
}

async function listApplications(userId) {
  const applications = await Application.findAll({
    where: { user_id: userId },
    include: [{ model: Job, as: 'job' }],
    order: [['created_at', 'DESC']],
    limit: 100,
  });
  return applications.map((application) => ({
    ...application.toJSON(),
    draft_subject: null,
    draft_body: null,
    draft_inactive: application.status === 'draft',
  }));
}

async function markApplicationSent(userId, applicationId) {
  void userId;
  void applicationId;
  throw new AppError(409, 'GMAIL_CONNECTION_REQUIRED', 'Connect Gmail and enable automatic application sending before an HR application can be sent or marked as sent.');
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
