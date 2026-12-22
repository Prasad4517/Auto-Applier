'use strict';

const crypto = require('node:crypto');
const { extractJobFacts, stripMarkup } = require('./job-extraction');
const { parsePublishedAt, safeHttpUrl } = require('./providers/provider-utils');
const { assessJobRisk } = require('./risk-assessment');
const { isBlockedHost } = require('./content-extractor');

function text(value) {
  if (typeof value === 'string') return stripMarkup(value).trim();
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ');
  if (value && typeof value === 'object') return text(value.name || value.value || value.text || '');
  return '';
}

function addressFromJobPosting(data) {
  const locations = Array.isArray(data.jobLocation) ? data.jobLocation : [data.jobLocation];
  const address = locations.map((location) => location?.address || location).find((item) => item && typeof item === 'object') || {};
  return {
    city: text(address.addressLocality).slice(0, 100) || null,
    state: text(address.addressRegion).slice(0, 100) || null,
    country: text(address.addressCountry?.name || address.addressCountry).slice(0, 100) || null,
  };
}

function salaryText(value) {
  if (value === null || value === undefined) return null;
  const object = typeof value === 'object' ? value : { value };
  const amount = object.value && typeof object.value === 'object' ? object.value : object;
  const parts = [object.currency, amount.minValue, amount.maxValue, amount.value, amount.unitText]
    .filter((part) => part !== null && part !== undefined && part !== '');
  return parts.length ? parts.join(' ').slice(0, 255) : null;
}

function salaryAmounts(value) {
  if (value === null || value === undefined) return { minimum: null, maximum: null };
  const object = typeof value === 'object' ? value : { value };
  const amount = object.value && typeof object.value === 'object' ? object.value : object;
  const numericSalary = (candidate) => {
    const parsed = Number(candidate);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1_000_000_000 ? parsed : null;
  };
  const minimum = numericSalary(amount.minValue ?? amount.value);
  const maximum = numericSalary(amount.maxValue ?? amount.value);
  return { minimum, maximum };
}

function structuredSkills(value) {
  const candidates = Array.isArray(value) ? value : [value];
  return [...new Set(candidates.flatMap((candidate) => text(candidate).split(/[,;\n]/).map((skill) => skill.trim()).filter(Boolean)))].slice(0, 50);
}

function safeApplicationUrl(value, sourceUrl) {
  const safe = safeHttpUrl(value);
  if (!safe) return sourceUrl;
  try {
    const url = new URL(safe);
    return url.protocol === 'https:' && !isBlockedHost(url.hostname) ? url.toString() : sourceUrl;
  } catch {
    return sourceUrl;
  }
}

function normalizeJobPosting({ data, evidence: jsonEvidence }, { sourceUrl, sourceName, sourceHost }) {
  if (!data || typeof data !== 'object') return null;
  const title = text(data.title).slice(0, 255);
  const companyName = text(data.hiringOrganization?.name || data.hiringOrganization).slice(0, 255);
  const description = stripMarkup(data.description).slice(0, 100000);
  const cleanSourceUrl = safeHttpUrl(sourceUrl);
  const applicationUrl = safeApplicationUrl(data.url, cleanSourceUrl);
  if (!title || !companyName || !cleanSourceUrl || description.length < 80) return null;

  const facts = extractJobFacts(description);
  const listedSkills = structuredSkills(data.skills);
  const requiredSkills = [...new Set([...facts.requiredSkills, ...listedSkills])].slice(0, 50);
  const responsibilities = text(data.responsibilities || data.responsibility);
  const education = text(data.educationRequirements || data.qualifications);
  const location = addressFromJobPosting(data);
  const posted = parsePublishedAt(data.datePosted);
  const deadline = parsePublishedAt(data.validThrough);
  const email = facts.emailApplication;
  const employmentType = text(data.employmentType).slice(0, 50) || null;
  const workMode = String(data.jobLocationType || '').toUpperCase() === 'TELECOMMUTE' ? 'remote' : null;
  const id = text(data.identifier?.value || data.identifier || data.url || cleanSourceUrl).slice(0, 255);
  const contentHash = crypto.createHash('sha256').update(jsonEvidence || description).digest('hex');
  const fingerprint = crypto.createHash('sha256')
    .update(`${title.toLowerCase()}|${companyName.toLowerCase()}|${location.city || ''}|${description.toLowerCase()}`)
    .digest('hex');
  const risk = assessJobRisk({ description, hrEmail: email?.email || null, sourceUrl: cleanSourceUrl, sourceType: 'tavily' });
  const fieldFact = (value, key) => value ? { value, source_field: `schema.org/JobPosting.${key}`, source_url: cleanSourceUrl, evidence: (jsonEvidence || '').slice(0, 500) } : null;
  const deadlineDate = deadline.date;
  const salary = salaryAmounts(data.baseSalary);

  return {
    title,
    company_name: companyName,
    description,
    requirements: {
      passing_years: facts.passingYears,
      graduation_years_are_strict: facts.graduationYearsAreStrict,
      experience_min_months: facts.experienceMinMonths,
      experience_max_months: facts.experienceMaxMonths,
      education: education ? [education] : [],
      application_source: sourceHost,
    },
    required_skills: requiredSkills,
    preferred_skills: facts.preferredSkills,
    responsibilities: responsibilities ? [responsibilities] : [],
    experience_min_months: facts.experienceMinMonths,
    experience_max_months: facts.experienceMaxMonths,
    experience_min_is_strict: facts.experienceMinIsStrict,
    experience_max_is_strict: facts.experienceMaxIsStrict,
    salary_min: salary.minimum,
    salary_max: salary.maximum,
    salary_currency: text(data.baseSalary?.currency).slice(0, 10) || 'INR',
    employment_type: employmentType,
    work_mode: workMode,
    city: location.city,
    state: location.state,
    country: location.country,
    source_name: sourceName,
    source_job_id: id,
    requisition_id: text(data.identifier?.value).slice(0, 255) || null,
    source_url: cleanSourceUrl.slice(0, 1000),
    source_urls: [cleanSourceUrl],
    fingerprint,
    application_method: email ? 'email' : (applicationUrl ? 'website' : 'unknown'),
    hr_email: email?.email || null,
    email_application_evidence: email?.evidence?.slice(0, 500) || null,
    application_url: applicationUrl.slice(0, 1000),
    salary_text: salaryText(data.baseSalary),
    verification_status: 'verified_from_source',
    risk_status: risk.risk_status,
    risk_flags: risk.risk_flags,
    field_evidence: {
      title: fieldFact(title, 'title'),
      company_name: fieldFact(companyName, 'hiringOrganization.name'),
      location: fieldFact([location.city, location.state, location.country].filter(Boolean).join(', '), 'jobLocation'),
      posted_at: fieldFact(data.datePosted, 'datePosted'),
      valid_through: fieldFact(data.validThrough, 'validThrough'),
      application_method: fieldFact(email ? 'email' : 'website', email ? 'description' : 'url'),
      application_url: fieldFact(applicationUrl, 'url'),
      employment_type: fieldFact(employmentType, 'employmentType'),
      work_mode: fieldFact(workMode, 'jobLocationType'),
      salary: fieldFact(salaryText(data.baseSalary), 'baseSalary'),
      experience: fieldFact({ minimum_months: facts.experienceMinMonths, maximum_months: facts.experienceMaxMonths }, 'description'),
      passing_years: facts.passingYears.map((year) => ({ value: year, source_field: 'description', source_url: cleanSourceUrl })),
      hr_email: email ? { value: email.email, evidence: email.evidence, source_url: cleanSourceUrl } : null,
      required_skills: [
        ...facts.requiredSkills.map((skill) => ({ value: skill, evidence: skill, source_url: cleanSourceUrl })),
        ...listedSkills.map((skill) => ({ value: skill, source_field: 'schema.org/JobPosting.skills', source_url: cleanSourceUrl })),
      ],
      preferred_skills: facts.preferredSkills.map((skill) => ({ value: skill, evidence: skill, source_url: cleanSourceUrl })),
      responsibilities: responsibilities ? [{ value: responsibilities, evidence: (jsonEvidence || '').slice(0, 500), source_url: cleanSourceUrl }] : [],
      education: education ? [{ value: education, evidence: (jsonEvidence || '').slice(0, 500), source_url: cleanSourceUrl }] : [],
      risk_flags: risk.risk_flags,
    },
    posted_at: posted.date,
    posted_at_precision: posted.precision,
    application_deadline: deadlineDate,
    first_seen_at: new Date(),
    last_seen_at: new Date(),
    last_verified_at: new Date(),
    job_status: deadlineDate && deadlineDate < new Date() ? 'expired' : 'active',
    content_hash: contentHash,
    observation_evidence: email?.evidence || jsonEvidence,
  };
}

module.exports = { normalizeJobPosting };
