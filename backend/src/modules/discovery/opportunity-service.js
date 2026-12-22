'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { UserProfile, Job, JobDuplicateCandidate, WalkinDrive, Application, Notification, NotificationPreference } = require('../../models');
const { calculateMatch } = require('./matching-service');
const { indiaToday } = require('./opportunity-validator');
const discoverySettings = require('../../config/discovery-settings');
const { classifyFreshness } = require('./freshness');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JOB_SUMMARY_MATCH_ATTRIBUTES = Object.freeze([
  'title', 'requirements', 'required_skills', 'experience_min_months', 'experience_max_months',
  'experience_min_is_strict', 'experience_max_is_strict', 'city', 'state', 'country', 'work_mode',
  'education', 'passing_years', 'graduation_years_are_strict', 'posted_at', 'posted_at_precision',
  'application_method', 'hr_email',
]);
const WALKIN_SUMMARY_MATCH_ATTRIBUTES = Object.freeze([
  'job_title', 'required_skills', 'experience_min_months', 'experience_max_months',
  'experience_min_is_strict', 'experience_max_is_strict', 'city', 'state', 'country', 'work_mode',
  'education', 'passing_years', 'graduation_years_are_strict',
]);

function assertUuid(value, code, message) {
  if (!UUID_PATTERN.test(String(value || ''))) throw new AppError(400, code, message);
}

function freshSince() {
  return new Date(Date.now() - discoverySettings.staleAfterDays * 24 * 60 * 60 * 1000);
}

function todayUtcStart() {
  return new Date(`${indiaToday()}T00:00:00.000Z`);
}

function eligibleJobWhere() {
  return {
    job_status: 'active',
    verification_status: 'verified_from_source',
    application_method: { [Op.in]: ['email', 'website'] },
    last_verified_at: { [Op.gte]: freshSince() },
    [Op.and]: [{ [Op.or]: [{ application_deadline: null }, { application_deadline: { [Op.gte]: todayUtcStart() } }] }],
  };
}

function eligibleWalkinWhere() {
  return {
    drive_status: { [Op.in]: ['upcoming', 'unknown'] },
    verification_status: { [Op.ne]: 'suspicious' },
    [Op.and]: [{ [Op.or]: [{ drive_date: null }, { drive_date: { [Op.gte]: indiaToday() } }] }],
  };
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

function enumFilter(query, name, allowed, fallback = 'all') {
  const value = scalarText(query[name] || fallback).toLowerCase();
  if (!allowed.includes(value)) throw new AppError(400, `INVALID_${name.toUpperCase()}_FILTER`, `The ${name} filter value is invalid.`);
  return value;
}

function locationFilterValue(item) {
  return [item.city, item.state, item.country].filter((part) => typeof part === 'string' && part.trim()).join(', ') || 'Location not listed';
}

function sourceFilterValue(item) {
  try { return new URL(item.source_url).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return item.source_name || 'Source not listed'; }
}

function experienceMatchesFilter(job, filter) {
  const ranges = { entry: [0, 12], early: [12, 36], mid: [36, 60], senior: [60, Number.POSITIVE_INFINITY] };
  const range = ranges[filter];
  if (!range) return true;
  if (!Number.isInteger(job.experience_min_months) && !Number.isInteger(job.experience_max_months)) return false;
  const minimum = Number.isInteger(job.experience_min_months) ? job.experience_min_months : 0;
  const maximum = Number.isInteger(job.experience_max_months) ? job.experience_max_months : Number.POSITIVE_INFINITY;
  return minimum <= range[1] && maximum >= range[0];
}

function matchScoreFilter(score, filter) {
  if (filter === 'strong') return score >= 75;
  if (filter === 'good') return score >= 50 && score < 75;
  if (filter === 'possible') return score < 50;
  return true;
}

function dateValue(value) {
  const timestamp = value ? new Date(value).getTime() : 0;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

async function listJobs(userId, query) {
  const profile = await candidateProfile(userId);
  if (!profile) return { jobs: [], page: 1, limit: 20, total: 0, profileRequired: true };
  const { page, limit, offset } = parsePagination(query);
  const where = eligibleJobWhere();
  const legacyMethod = enumFilter(query, 'applicationMethod', ['all', 'email', 'website']);
  const application = enumFilter(query, 'application', ['all', 'email', 'website'], legacyMethod);
  const freshness = enumFilter(query, 'freshness', ['all', 'fresh', 'recent', 'old', 'unknown']);
  const risk = enumFilter(query, 'risk', ['all', 'clear', 'review_required', 'blocked']);
  const matchFilter = enumFilter(query, 'match', ['all', 'strong', 'good', 'possible']);
  const experience = enumFilter(query, 'experience', ['all', 'entry', 'early', 'mid', 'senior']);
  const sort = enumFilter(query, 'sort', ['best', 'newest'], 'best');
  const location = scalarText(query.location || 'all');
  const source = scalarText(query.source || 'all').toLowerCase();
  if (application !== 'all') where.application_method = application;
  if (application === 'email') where.hr_email = { [Op.ne]: null };
  if (risk !== 'all') where.risk_status = risk;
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
  const rows = await Job.findAll({
    where,
    order: [['posted_at', 'DESC'], ['created_at', 'DESC']],
  });
  const formatted = rows.map((job) => formatJobMatch(job, profile));
  const locations = new Set();
  const sources = new Set();
  const filtered = formatted.filter((job) => {
    if (!isVisibleMatch(job.match)) return false;
    const jobLocation = locationFilterValue(job);
    const jobSource = sourceFilterValue(job);
    locations.add(jobLocation);
    sources.add(jobSource);
    if (freshness !== 'all' && job.freshness.status !== freshness) return false;
    if (matchFilter !== 'all' && !matchScoreFilter(job.match.match_score, matchFilter)) return false;
    if (!experienceMatchesFilter(job, experience)) return false;
    if (location !== 'all' && jobLocation !== location) return false;
    if (source !== 'all' && jobSource !== source) return false;
    return true;
  });
  filtered.sort((left, right) => sort === 'newest'
    ? dateValue(right.posted_at || right.created_at) - dateValue(left.posted_at || left.created_at)
    : (right.match.match_score - left.match.match_score) || dateValue(right.posted_at || right.created_at) - dateValue(left.posted_at || left.created_at));
  const total = filtered.length;
  const jobs = await addPendingDuplicateFlags(filtered.slice(offset, offset + limit));
  return {
    jobs,
    page,
    limit,
    total,
    profileRequired: false,
    filterOptions: { locations: [...locations].sort(), sources: [...sources].sort() },
  };
}

async function getOpportunitySummary(userId) {
  const profile = await candidateProfile(userId);
  if (!profile) {
    return {
      profileRequired: true,
      jobs: { total: 0, email: 0, website: 0 },
      walkinDrives: { total: 0 },
    };
  }

  const jobWhere = eligibleJobWhere();
  const walkinWhere = eligibleWalkinWhere();
  const [jobRows, driveRows] = await Promise.all([
    Job.findAll({ where: jobWhere, attributes: JOB_SUMMARY_MATCH_ATTRIBUTES }),
    WalkinDrive.findAll({ where: walkinWhere, attributes: WALKIN_SUMMARY_MATCH_ATTRIBUTES }),
  ]);

  const jobs = { total: 0, email: 0, website: 0 };
  for (const row of jobRows) {
    const { match } = formatJobMatch(row, profile);
    if (!isVisibleMatch(match)) continue;
    jobs.total += 1;
    if (row.application_method === 'email' && row.hr_email !== null && row.hr_email !== undefined) jobs.email += 1;
    if (row.application_method === 'website') jobs.website += 1;
  }
  let walkinTotal = 0;
  for (const drive of driveRows) {
    const { match } = formatWalkinMatch(drive, profile);
    if (isVisibleMatch(match)) walkinTotal += 1;
  }

  return { profileRequired: false, jobs, walkinDrives: { total: walkinTotal } };
}

async function getJob(userId, jobId) {
  assertUuid(jobId, 'INVALID_JOB_ID', 'The job identifier is invalid.');
  const profile = await candidateProfile(userId);
  if (!profile) throw new AppError(409, 'PROFILE_REQUIRED', 'Add a confirmed candidate profile before viewing job matches.');
  const job = await Job.findOne({
    where: {
      ...eligibleJobWhere(),
      id: jobId,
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
  const verification = enumFilter(query, 'verification', ['all', 'verified']);
  const sort = enumFilter(query, 'sort', ['soonest', 'newest'], 'soonest');
  const location = scalarText(query.location || 'all');
  const where = eligibleWalkinWhere();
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
  const rows = await WalkinDrive.findAll({
    where,
    order: [['drive_date', 'ASC'], ['created_at', 'DESC']],
  });
  const locations = new Set();
  const filtered = rows.map((drive) => formatWalkinMatch(drive, profile)).filter((drive) => {
    if (!isVisibleMatch(drive.match)) return false;
    const driveLocation = locationFilterValue(drive);
    locations.add(driveLocation);
    if (verification === 'verified' && drive.verification_status !== 'verified_from_source') return false;
    if (location !== 'all' && driveLocation !== location) return false;
    return true;
  });
  filtered.sort((left, right) => sort === 'newest'
    ? dateValue(right.posted_at || right.created_at) - dateValue(left.posted_at || left.created_at)
    : (dateValue(left.drive_date) || Number.MAX_SAFE_INTEGER) - (dateValue(right.drive_date) || Number.MAX_SAFE_INTEGER));
  const total = filtered.length;
  const drives = filtered.slice(offset, offset + limit);
  return { drives, page, limit, total, profileRequired: false, filterOptions: { locations: [...locations].sort() } };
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
  getOpportunitySummary,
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
