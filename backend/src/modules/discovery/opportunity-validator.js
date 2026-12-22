'use strict';

const settings = require('../../config/discovery-settings');
const { assessJobRisk } = require('./risk-assessment');
const { findEmailApplication } = require('./job-extraction');

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const APPLICATION_INTENT = /(?:send|share|email|mail|forward|submit|apply|reach\s+out).{0,100}(?:resume|cv|profile|application|candidature|mailbox)|(?:resume|cv|profile|application).{0,100}(?:send|share|email|mail|forward|submit|apply|reach\s+out)/i;

function normalizedText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function evidenceIsPresent(text, evidence) {
  if (typeof evidence !== 'string' || !evidence.trim()) return false;
  return normalizedText(text).includes(normalizedText(evidence));
}

function supportedValue(text, fact) {
  if (!fact || fact.value === null || fact.value === undefined) return null;
  return evidenceIsPresent(text, fact.evidence) ? fact.value : null;
}

function supportedList(text, facts) {
  return (Array.isArray(facts) ? facts : [])
    .filter((fact) => typeof fact?.value === 'string' && fact.value.trim() && evidenceIsPresent(text, fact.evidence))
    .slice(0, 100)
    .map((fact) => fact.value.trim().slice(0, 255));
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? value
    : null;
}

function validTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
}

function safeHttpsUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function hasEmailApplicationIntent(text, email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalizedEmail)) return false;
  const lowerText = text.toLowerCase();
  let position = lowerText.indexOf(normalizedEmail);
  while (position >= 0) {
    const context = lowerText.slice(Math.max(0, position - 180), Math.min(lowerText.length, position + normalizedEmail.length + 180));
    if (APPLICATION_INTENT.test(context)) return true;
    position = lowerText.indexOf(normalizedEmail, position + normalizedEmail.length);
  }
  return false;
}

function evidenceRecord(data, text) {
  const record = {};
  for (const [key, value] of Object.entries(data)) {
    if (value && value.evidence && evidenceIsPresent(text, value.evidence)) {
      record[key] = { value: value.value, evidence: value.evidence.slice(0, 500) };
    } else if (Array.isArray(value)) {
      const supported = value.filter((item) => item?.evidence && evidenceIsPresent(text, item.evidence));
      if (supported.length > 0) {
        record[key] = supported.slice(0, 100).map((item) => ({ value: item.value, evidence: item.evidence.slice(0, 500) }));
      }
    }
  }
  return record;
}

function descriptionValue(pageText, fields) {
  const location = [fields.city, fields.state, fields.country].filter(Boolean).join(', ');
  const skills = (fields.requiredSkills || []).slice(0, 15).join(', ');
  const responsibilities = (fields.responsibilities || []).slice(0, 10).join('; ');
  const experience = fields.experienceMinMonths === null && fields.experienceMaxMonths === null
    ? ''
    : ` Experience: ${fields.experienceMinMonths ?? 0}–${fields.experienceMaxMonths ?? 'unspecified'} months.`;
  return [
    `${fields.title} at ${fields.companyName}${location ? ` in ${location}` : ''}.`,
    skills ? `Required skills: ${skills}.` : '',
    responsibilities ? `Role details: ${responsibilities}.` : '',
    experience,
  ].filter(Boolean).join(' ').slice(0, 2000);
}

function indiaToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function validateExtraction(extraction, pageText, canonicalUrl, sourceName, { allowMissingSourceUrl = false } = {}) {
  const sourceUrl = safeHttpsUrl(canonicalUrl);
  if ((!sourceUrl && !allowMissingSourceUrl) || (sourceUrl && sourceUrl.length > 1000)) return null;
  if (!extraction || extraction.opportunityType === 'irrelevant' || extraction.isHiring?.value !== true
      || !evidenceIsPresent(pageText, extraction.isHiring?.evidence)) return null;

  const title = supportedValue(pageText, extraction.title)?.trim() || null;
  const companyName = supportedValue(pageText, extraction.companyName)?.trim() || null;
  if (!title || title.length > 255 || !companyName || companyName.length > 255) return null;
  const city = supportedValue(pageText, extraction.city)?.trim().slice(0, 100) || null;
  const state = supportedValue(pageText, extraction.state)?.trim().slice(0, 100) || null;
  const country = supportedValue(pageText, extraction.country)?.trim().slice(0, 100) || null;
  const requiredSkills = supportedList(pageText, extraction.requiredSkills);
  const preferredSkills = supportedList(pageText, extraction.preferredSkills);
  const responsibilities = supportedList(pageText, extraction.responsibilities);
  const education = supportedList(pageText, extraction.education);
  const passingYears = (Array.isArray(extraction.passingYears) ? extraction.passingYears : [])
    .filter((fact) => Number.isInteger(fact?.value) && fact.value >= 1900 && fact.value <= 2100 && evidenceIsPresent(pageText, fact.evidence))
    .map((fact) => fact.value)
    .filter((year, index, years) => years.indexOf(year) === index)
    .slice(0, 50);
  const experienceMinMonths = supportedValue(pageText, extraction.experienceMinMonths);
  const experienceMaxMonths = supportedValue(pageText, extraction.experienceMaxMonths);
  if (Number.isInteger(experienceMinMonths) && experienceMinMonths > 1200) return null;
  if (Number.isInteger(experienceMaxMonths) && experienceMaxMonths > 1200) return null;
  if (Number.isInteger(experienceMinMonths) && Number.isInteger(experienceMaxMonths) && experienceMaxMonths < experienceMinMonths) return null;
  const experienceMinIsStrict = extraction.experienceMinIsStrict?.value === true && evidenceIsPresent(pageText, extraction.experienceMinIsStrict.evidence);
  const experienceMaxIsStrict = extraction.experienceMaxIsStrict?.value === true && evidenceIsPresent(pageText, extraction.experienceMaxIsStrict.evidence);
  const fieldEvidence = evidenceRecord(extraction, pageText);
  const postedAt = validDate(supportedValue(pageText, extraction.postedAt));

  if (extraction.opportunityType === 'email_job') {
    const email = supportedValue(pageText, extraction.hrEmail)?.trim().toLowerCase() || null;
    const applicationEvidence = extraction.hrEmail?.evidence || '';
    const evidenceEmail = findEmailApplication(applicationEvidence);
    const appMethod = extraction.applicationMethod === 'email' && email && evidenceIsPresent(pageText, applicationEvidence)
      && (applicationEvidence.toLowerCase().includes(email) || evidenceEmail?.email === email)
      && (hasEmailApplicationIntent(applicationEvidence, email) || evidenceEmail?.email === email);
    if (!appMethod || email.length > 254) return null;

    const deadline = validDate(supportedValue(pageText, extraction.deadline));
    const expired = Boolean(deadline && deadline < indiaToday());
    const fieldEvidenceRecord = evidenceRecord({
      title: extraction.title,
      companyName: extraction.companyName,
      city: extraction.city,
      requiredSkills: extraction.requiredSkills,
      responsibilities: extraction.responsibilities,
      hrEmail: extraction.hrEmail,
      deadline: extraction.deadline,
    }, pageText);
    const risk = assessJobRisk({ description: pageText, hrEmail: email, sourceUrl, sourceType: 'brave' });
    return {
      type: 'email_job',
      title,
      companyName,
      description: descriptionValue(pageText, {
        title, companyName, city, state, country, requiredSkills, responsibilities,
        experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
        experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
      }),
      requiredSkills,
      preferredSkills,
      responsibilities,
      education,
      experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
      experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
      experienceMinIsStrict,
      experienceMaxIsStrict,
      employmentType: supportedValue(pageText, extraction.employmentType)?.slice(0, 50) || null,
      workMode: supportedValue(pageText, extraction.workMode)?.slice(0, 30) || null,
      salaryText: supportedValue(pageText, extraction.salaryText)?.slice(0, 255) || null,
      city,
      state,
      country,
      hrEmail: email,
      emailApplicationEvidence: applicationEvidence.slice(0, 500),
      applicationMethod: 'email',
      applicationUrl: safeHttpsUrl(supportedValue(pageText, extraction.applicationUrl))?.slice(0, 1000) || null,
      applicationDeadline: deadline,
      postedAt: postedAt ? new Date(`${postedAt}T00:00:00.000Z`) : null,
      postedAtPrecision: postedAt ? 'day' : 'unknown',
      joiningPreference: supportedValue(pageText, extraction.joiningPreference)?.slice(0, 100) || null,
      sourceName,
      sourceUrl,
      sourceUrls: sourceUrl ? [sourceUrl] : [],
      verificationStatus: 'verified_from_source',
      riskStatus: risk.risk_status,
      riskFlags: risk.risk_flags,
      jobStatus: expired ? 'expired' : 'active',
      fieldEvidence: fieldEvidenceRecord,
      fingerprintFields: [companyName, title, city || '', email, deadline || ''].map((part) => String(part).toLowerCase().trim()),
    };
  }

  if (extraction.opportunityType === 'job_posting') {
    if (extraction.applicationMethod !== 'website') return null;
    const applicationUrl = safeHttpsUrl(supportedValue(pageText, extraction.applicationUrl)) || sourceUrl;
    if (!applicationUrl) return null;
    const deadline = validDate(supportedValue(pageText, extraction.deadline));
    const expired = Boolean(deadline && deadline < indiaToday());
    const risk = assessJobRisk({ description: pageText, hrEmail: null, sourceUrl, sourceType: 'user_submission' });
    return {
      type: 'job_posting',
      title,
      companyName,
      description: descriptionValue(pageText, {
        title, companyName, city, state, country, requiredSkills, responsibilities,
        experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
        experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
      }),
      requiredSkills,
      preferredSkills,
      responsibilities,
      education,
      passingYears,
      graduationYearsAreStrict: extraction.graduationYearsAreStrict?.value === true && evidenceIsPresent(pageText, extraction.graduationYearsAreStrict.evidence),
      experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
      experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
      experienceMinIsStrict,
      experienceMaxIsStrict,
      employmentType: supportedValue(pageText, extraction.employmentType)?.slice(0, 50) || null,
      workMode: supportedValue(pageText, extraction.workMode)?.slice(0, 30) || null,
      salaryText: supportedValue(pageText, extraction.salaryText)?.slice(0, 255) || null,
      city,
      state,
      country,
      hrEmail: null,
      emailApplicationEvidence: null,
      applicationMethod: 'website',
      applicationUrl: applicationUrl.slice(0, 1000),
      applicationDeadline: deadline,
      postedAt: postedAt ? new Date(`${postedAt}T00:00:00.000Z`) : null,
      postedAtPrecision: postedAt ? 'day' : 'unknown',
      sourceName,
      sourceUrl,
      sourceUrls: sourceUrl ? [sourceUrl] : [],
      verificationStatus: 'verified_from_source',
      riskStatus: risk.risk_status,
      riskFlags: risk.risk_flags,
      jobStatus: expired ? 'expired' : 'active',
      fieldEvidence: evidenceRecord(extraction, pageText),
      fingerprintFields: [companyName, title, city || '', applicationUrl, deadline || ''].map((part) => String(part).toLowerCase().trim()),
    };
  }

  if (extraction.opportunityType !== 'walkin_drive') return null;
  const driveDate = validDate(supportedValue(pageText, extraction.driveDate));
  const registrationDeadline = validDate(supportedValue(pageText, extraction.registrationDeadline));
  const cancelled = extraction.isCancelled?.value === true && evidenceIsPresent(pageText, extraction.isCancelled.evidence);
  const venueAddress = supportedValue(pageText, extraction.venueAddress)?.trim() || null;
  const verified = Boolean(driveDate && venueAddress);
  const driveStatus = cancelled
    ? 'cancelled'
    : driveDate && driveDate < indiaToday()
      ? 'expired'
      : verified
        ? 'upcoming'
        : 'unknown';
  const contactEmail = supportedValue(pageText, extraction.contactEmail)?.trim().toLowerCase() || null;
  return {
    type: 'walkin_drive',
    title,
    companyName,
    description: descriptionValue(pageText, {
      title, companyName, city, state, country, requiredSkills, responsibilities,
      experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
      experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
    }),
    requiredSkills,
    preferredSkills,
    responsibilities,
    employmentType: supportedValue(pageText, extraction.employmentType)?.slice(0, 50) || null,
    workMode: supportedValue(pageText, extraction.workMode)?.slice(0, 30) || null,
    salaryText: supportedValue(pageText, extraction.salaryText)?.slice(0, 255) || null,
    education,
    passingYears,
    graduationYearsAreStrict: extraction.graduationYearsAreStrict?.value === true && evidenceIsPresent(pageText, extraction.graduationYearsAreStrict.evidence),
    experienceMinMonths: Number.isInteger(experienceMinMonths) ? experienceMinMonths : null,
    experienceMaxMonths: Number.isInteger(experienceMaxMonths) ? experienceMaxMonths : null,
    experienceMinIsStrict,
    experienceMaxIsStrict,
    driveDate,
    reportingStartTime: validTime(supportedValue(pageText, extraction.reportingStartTime)),
    reportingEndTime: validTime(supportedValue(pageText, extraction.reportingEndTime)),
    venueAddress: venueAddress?.slice(0, 5000) || null,
    city,
    state,
    country,
    documentsRequired: supportedList(pageText, extraction.documentsRequired),
    interviewRounds: supportedList(pageText, extraction.interviewRounds),
    registrationUrl: safeHttpsUrl(supportedValue(pageText, extraction.registrationUrl))?.slice(0, 1000) || null,
    registrationDeadline,
    contactEmail: contactEmail && contactEmail.length <= 254 && EMAIL_PATTERN.test(contactEmail) ? contactEmail : null,
    contactEmailEvidence: supportedValue(pageText, extraction.contactEmail) ? extraction.contactEmail.evidence.slice(0, 500) : null,
    sourceName,
    sourceUrl,
    sourceUrls: sourceUrl ? [sourceUrl] : [],
    fingerprintFields: [companyName, title, city || '', driveDate || '', venueAddress || ''].map((part) => String(part).toLowerCase().trim()),
    fieldEvidence: evidenceRecord(extraction, pageText),
    verificationStatus: verified ? 'verified_from_source' : 'unverified',
    driveStatus,
    postedAt: postedAt ? new Date(`${postedAt}T00:00:00.000Z`) : null,
  };
}

module.exports = { validateExtraction, evidenceIsPresent, hasEmailApplicationIntent, safeHttpsUrl, indiaToday };
