'use strict';

const { classifyFreshness } = require('../discovery/freshness');
const { hasEmailApplicationIntent, indiaToday } = require('../discovery/opportunity-validator');

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const ALLOWED_RESUME_TYPES = new Set(['pdf', 'docx', 'rtf']);

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function secureSourceUrl(value) {
  try {
    const source = new URL(value);
    return source.protocol === 'https:' && !source.username && !source.password;
  } catch {
    return false;
  }
}

function normalizedSecureUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function deadlineIsOpen(value) {
  if (!value) return true;
  const datePart = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return false;
  return datePart >= indiaToday();
}

function evaluateCandidate({ user, profile, job, resume, match, now = new Date(), settings }) {
  const failures = [];
  const flags = parseArray(job?.risk_flags);
  const hrEvidence = job?.field_evidence?.hr_email;
  const hrEmail = typeof job?.hr_email === 'string' ? job.hr_email.trim().toLowerCase() : '';
  const sourceUrls = [job?.source_url, ...parseArray(job?.source_urls)].map(normalizedSecureUrl).filter(Boolean);
  const evidenceSourceUrl = normalizedSecureUrl(hrEvidence?.source_url);
  const verifiedEmailEvidence = hrEvidence
    && String(hrEvidence.value || '').trim().toLowerCase() === hrEmail
    && typeof hrEvidence.evidence === 'string' && hrEvidence.evidence.trim().length > 0
    && evidenceSourceUrl && sourceUrls.includes(evidenceSourceUrl);
  const emailApplicationEvidence = typeof job?.email_application_evidence === 'string' && job.email_application_evidence.trim().length > 0;
  const explicitEmailApplicationInstruction = emailApplicationEvidence && hasEmailApplicationIntent(job.email_application_evidence, hrEmail);

  if (!user || user.status !== 'active' || !user.email_verified_at) failures.push('USER_NOT_READY');
  if (!profile || typeof profile.full_name !== 'string' || !profile.full_name.trim()) failures.push('PROFILE_INCOMPLETE');
  if (!resume || resume.parsing_status !== 'completed' || resume.malware_scan_status !== 'clean') failures.push('RESUME_NOT_READY');
  if (!resume || !ALLOWED_RESUME_TYPES.has(String(resume.file_type || '').toLowerCase())) failures.push('RESUME_TYPE_UNSUPPORTED');
  if (resume && Number(resume.file_size) > settings.maxAttachmentBytes) failures.push('RESUME_TOO_LARGE');
  if (!job || job.job_status !== 'active') failures.push('JOB_NOT_ACTIVE');
  if (!job || job.application_method !== 'email') failures.push('NOT_EMAIL_APPLICATION');
  if (!job || job.verification_status !== 'verified_from_source') failures.push('JOB_NOT_VERIFIED');
  if (!job || job.risk_status !== 'clear' || flags.length > 0) failures.push('JOB_RISK_REVIEW_REQUIRED');
  if (!job || !EMAIL_PATTERN.test(hrEmail) || !verifiedEmailEvidence || !explicitEmailApplicationInstruction) failures.push('HR_EMAIL_NOT_SOURCE_VERIFIED');
  if (!job || !secureSourceUrl(job.source_url)) failures.push('JOB_SOURCE_NOT_SECURE');
  if (!job || !deadlineIsOpen(job.application_deadline)) failures.push('APPLICATION_DEADLINE_PASSED');
  if (!job?.last_verified_at || new Date(job.last_verified_at).getTime() < now.getTime() - settings.freshHours * 60 * 60 * 1000) {
    failures.push('JOB_SOURCE_VERIFICATION_STALE');
  }
  const freshness = job
    ? classifyFreshness(job.posted_at, job.posted_at_precision, now, settings.freshHours, settings.freshHours / 24)
    : { status: 'unknown' };
  if (freshness.status !== 'fresh') failures.push('JOB_NOT_FRESH');
  if (!match || match.eligibility_status !== 'eligible' || Number(match.match_score) < settings.minMatchScore) failures.push('CANDIDATE_NOT_STRICTLY_ELIGIBLE');

  return { eligible: failures.length === 0, failures, freshness };
}

module.exports = { EMAIL_PATTERN, evaluateCandidate, parseArray };
