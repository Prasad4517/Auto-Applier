'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { Job, JobDuplicateCandidate } = require('../../models');

function normalize(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokens(value) {
  return new Set(normalize(value).split(/\s+/).filter((part) => part.length > 1));
}

function similarity(left, right) {
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    const path = url.pathname.replace(/\/$/, '') || '/';
    return `${url.protocol}//${url.host.toLowerCase()}${path}${url.search}`;
  } catch {
    return '';
  }
}

function compareJobs(left, right) {
  if (!left || !right || left.id === right.id) return null;
  const leftUrl = canonicalUrl(left.source_url);
  const rightUrl = canonicalUrl(right.source_url);
  if (leftUrl && leftUrl === rightUrl) return { score: 1, reason: 'same_source_url' };
  if (normalize(left.company_name) !== normalize(right.company_name)) return null;
  const sameRequisition = left.requisition_id && right.requisition_id
    && normalize(left.requisition_id) === normalize(right.requisition_id);
  if (sameRequisition) return { score: 1, reason: 'same_requisition_id' };

  const title = similarity(left.title, right.title);
  const description = similarity(left.description, right.description);
  const leftCity = normalize(left.city);
  const rightCity = normalize(right.city);
  const locationKnownBoth = Boolean(leftCity && rightCity);
  const sameLocation = !locationKnownBoth || leftCity === rightCity;
  const conflictingLocations = locationKnownBoth && !sameLocation;

  if (title === 1 && sameLocation && description >= 0.55) {
    return { score: Number((0.45 * title + 0.55 * description).toFixed(4)), reason: 'same_company_title_location_and_similar_description' };
  }
  if (title >= 0.85 && sameLocation && description >= 0.72) {
    return { score: Number((0.4 * title + 0.6 * description).toFixed(4)), reason: 'similar_company_title_location_and_description' };
  }
  if (conflictingLocations && title === 1 && description >= 0.92) {
    return { score: Number((0.45 * title + 0.55 * description).toFixed(4)), reason: 'same_company_title_and_near_identical_description_locations_differ' };
  }
  return null;
}

function orderedPair(firstId, secondId) {
  return String(firstId) < String(secondId) ? [firstId, secondId] : [secondId, firstId];
}

async function recordPossibleDuplicates(job) {
  const candidates = await Job.findAll({
    where: { id: { [Op.ne]: job.id }, company_name: job.company_name, job_status: 'active' },
    attributes: ['id', 'title', 'company_name', 'city', 'description', 'source_url', 'application_url', 'requisition_id'],
    limit: 100,
  });
  let created = 0;
  for (const candidate of candidates) {
    const comparison = compareJobs(job, candidate);
    if (!comparison) continue;
    const [job_a_id, job_b_id] = orderedPair(job.id, candidate.id);
    const [, wasCreated] = await JobDuplicateCandidate.findOrCreate({
      where: { job_a_id, job_b_id },
      defaults: { job_a_id, job_b_id, similarity_score: comparison.score, reason: comparison.reason, status: 'pending' },
    });
    if (wasCreated) created += 1;
  }
  return created;
}

async function listPendingDuplicates() {
  return JobDuplicateCandidate.findAll({
    where: { status: 'pending' },
    include: [
      { model: Job, as: 'jobA' },
      { model: Job, as: 'jobB' },
    ],
    order: [['created_at', 'ASC']],
    limit: 200,
  });
}

async function reviewDuplicate(candidateId, decision, reviewerId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(candidateId || ''))) {
    throw new AppError(400, 'INVALID_DUPLICATE_CANDIDATE_ID', 'The duplicate review identifier is invalid.');
  }
  if (!['confirmed_same', 'confirmed_distinct'].includes(decision)) {
    throw new AppError(400, 'INVALID_DUPLICATE_DECISION', 'Decision must be confirmed_same or confirmed_distinct.');
  }
  const candidate = await JobDuplicateCandidate.findByPk(candidateId);
  if (!candidate) throw new AppError(404, 'DUPLICATE_CANDIDATE_NOT_FOUND', 'The duplicate review item could not be found.');
  if (candidate.status !== 'pending') throw new AppError(409, 'DUPLICATE_ALREADY_REVIEWED', 'This duplicate pair has already been reviewed.');
  const [updated] = await JobDuplicateCandidate.update({ status: decision, reviewed_by: reviewerId, reviewed_at: new Date() }, {
    where: { id: candidateId, status: 'pending' },
  });
  if (updated !== 1) throw new AppError(409, 'DUPLICATE_ALREADY_REVIEWED', 'This duplicate pair has already been reviewed.');
  return JobDuplicateCandidate.findByPk(candidateId);
}

module.exports = { canonicalUrl, compareJobs, listPendingDuplicates, recordPossibleDuplicates, reviewDuplicate, similarity };
