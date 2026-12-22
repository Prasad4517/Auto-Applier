'use strict';

const crypto = require('node:crypto');
const { extractJobFacts, stripMarkup } = require('./job-extraction');
const { parsePublishedAt, safeHttpUrl } = require('./providers/provider-utils');
const { assessJobRisk } = require('./risk-assessment');

function normalizeLocation(value) {
  const clean = stripMarkup(value);
  if (!clean) return { city: null, state: null };
  const parts = clean.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1 && /^(india|united states|usa|canada|united kingdom|uk)$/i.test(parts.at(-1))) parts.pop();
  return { city: parts[0] || null, state: parts.length > 1 ? parts.slice(1).join(', ') : null };
}

function recordEvidence(value, sourceField, sourceUrl) {
  return value === null || value === undefined || value === ''
    ? null
    : { value, source_field: sourceField, source_url: sourceUrl };
}

function evidenceExcerpt(text, expression) {
  const match = expression.exec(String(text || ''));
  if (!match) return null;
  const start = Math.max(0, match.index - 80);
  const end = Math.min(String(text).length, match.index + match[0].length + 80);
  return String(text).slice(start, end).trim().slice(0, 500);
}

function evidenceForYear(text, year) {
  const content = String(text || '');
  const index = content.indexOf(String(year));
  if (index < 0) return null;
  return content.slice(Math.max(0, index - 80), Math.min(content.length, index + 100)).trim().slice(0, 500);
}

function mapProviderFields(raw, source) {
  if (source.source_type === 'greenhouse') {
    const officeLocations = Array.isArray(raw.offices) ? raw.offices.map((office) => office?.location || office?.name).filter(Boolean) : [];
    return {
      id: raw.id,
      title: raw.title,
      location: raw.location?.name || officeLocations[0] || '',
      description: raw.content || '',
      sourceUrl: raw.absolute_url,
      applicationUrl: raw.absolute_url,
      publishedAt: raw.first_published,
      employmentType: null,
      workMode: null,
      salaryText: null,
      requisitionId: raw.requisition_id || null,
    };
  }
  if (source.source_type === 'lever') {
    const location = raw.categories?.location || raw.categories?.allLocations?.join(', ') || '';
    return {
      id: raw.id,
      title: raw.text,
      location,
      description: raw.descriptionPlain || raw.openingPlain || raw.description || '',
      sourceUrl: raw.hostedUrl,
      applicationUrl: raw.applyUrl || raw.hostedUrl,
      publishedAt: raw.createdAt,
      employmentType: raw.categories?.commitment || null,
      workMode: raw.workplaceType || null,
      salaryText: raw.salaryRange
        ? [raw.salaryRange.currency, raw.salaryRange.min, raw.salaryRange.max].filter((item) => item !== null && item !== undefined && item !== '').join(' ')
        : raw.salaryDescriptionPlain || null,
      requisitionId: null,
    };
  }
  if (source.source_type === 'ashby') {
    const address = raw.address?.postalAddress || {};
    return {
      id: raw.id,
      title: raw.title,
      location: raw.location || address.addressLocality || '',
      description: raw.descriptionPlain || raw.descriptionHtml || '',
      sourceUrl: raw.jobUrl,
      applicationUrl: raw.applyUrl || raw.jobUrl,
      publishedAt: raw.publishedAt,
      employmentType: raw.employmentType || null,
      workMode: raw.workplaceType || (raw.isRemote ? 'remote' : null),
      salaryText: raw.compensation?.compensationTierSummary || raw.compensation?.scrapeableCompensationSalarySummary || null,
      requisitionId: null,
      country: address.addressCountry || null,
      state: address.addressRegion || null,
    };
  }
  return null;
}

function normalizeAtsJob(raw, source) {
  const mapped = mapProviderFields(raw, source);
  if (!mapped || (typeof mapped.id !== 'string' && !Number.isInteger(mapped.id))) return null;
  const title = stripMarkup(mapped.title).slice(0, 255);
  const companyName = stripMarkup(source.company_name).slice(0, 255);
  const sourceUrl = safeHttpUrl(mapped.sourceUrl);
  const applicationUrl = safeHttpUrl(mapped.applicationUrl) || sourceUrl;
  if (!title || !companyName || !sourceUrl) return null;

  const location = normalizeLocation(mapped.location);
  const facts = extractJobFacts(stripMarkup(mapped.description).slice(0, 100000));
  const published = parsePublishedAt(mapped.publishedAt);
  const sourceNamePrefix = `${source.source_type}:${source.board_identifier}`;
  const sourceNameSuffix = crypto.createHash('sha256').update(source.source_key || sourceNamePrefix).digest('hex').slice(0, 12);
  const sourceName = `${sourceNamePrefix.slice(0, 86)}:${sourceNameSuffix}`;
  const description = facts.description;
  const experienceEvidence = evidenceExcerpt(description, /\b(?:\d+(?:\.\d+)?\s*(?:(?:years?|yrs?|months?|mos?)\s*)?(?:-|\u2013|\u2014|to)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?|months?|mos?)|(?:minimum|at least|up to|maximum)?\s*\d+(?:\.\d+)?\s*(?:years?|yrs?|months?|mos?)\s*\+?\s*(?:of\s+)?experience)\b/i);
  const skillEvidence = (skills) => skills.map((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const evidence = evidenceExcerpt(description, new RegExp(escaped, 'i'));
    return evidence ? { value: skill, evidence } : null;
  }).filter(Boolean);
  const hash = crypto.createHash('sha256')
    .update(`${title.toLowerCase()}|${companyName.toLowerCase()}|${location.city?.toLowerCase() || ''}|${description.toLowerCase()}`)
    .digest('hex');
  const emailApplication = facts.emailApplication;
  const permissionSource = source.source_key || sourceName;
  const risk = assessJobRisk({
    description,
    hrEmail: emailApplication?.email || null,
    sourceUrl,
    sourceType: 'ats',
  });
  const workMode = mapped.workMode || (/remote|work from home|anywhere/i.test(mapped.location) ? 'remote' : null);

  return {
    title,
    company_name: companyName,
    description,
    requirements: {
      passing_years: facts.passingYears,
      graduation_years_are_strict: facts.graduationYearsAreStrict,
      experience_min_months: facts.experienceMinMonths,
      experience_max_months: facts.experienceMaxMonths,
      application_source: permissionSource,
    },
    required_skills: facts.requiredSkills,
    preferred_skills: facts.preferredSkills,
    experience_min_months: facts.experienceMinMonths,
    experience_max_months: facts.experienceMaxMonths,
    experience_min_is_strict: facts.experienceMinIsStrict,
    experience_max_is_strict: facts.experienceMaxIsStrict,
    salary_currency: 'INR',
    employment_type: mapped.employmentType,
    work_mode: workMode,
    city: location.city,
    state: mapped.state || location.state,
    country: mapped.country || source.country || null,
    source_name: sourceName,
    source_job_id: String(mapped.id).slice(0, 255),
    source_url: sourceUrl.slice(0, 1000),
    source_urls: [sourceUrl],
    fingerprint: hash,
    application_method: emailApplication ? 'email' : (applicationUrl ? 'website' : 'unknown'),
    hr_email: emailApplication?.email || null,
    email_application_evidence: emailApplication?.evidence.slice(0, 500) || null,
    application_url: applicationUrl?.slice(0, 1000) || null,
    salary_text: mapped.salaryText ? stripMarkup(mapped.salaryText).slice(0, 255) : null,
    verification_status: 'verified_from_source',
    risk_status: risk.risk_status,
    risk_flags: risk.risk_flags,
    requisition_id: mapped.requisitionId ? String(mapped.requisitionId).slice(0, 255) : null,
    field_evidence: {
      title: recordEvidence(title, 'title', sourceUrl),
      company_name: recordEvidence(companyName, 'configured_company_name', sourceUrl),
      location: recordEvidence(mapped.location, 'location', sourceUrl),
      posted_at: recordEvidence(mapped.publishedAt, source.source_type === 'greenhouse' ? 'first_published' : 'published_at', sourceUrl),
      hr_email: emailApplication ? { value: emailApplication.email, evidence: emailApplication.evidence, source_url: sourceUrl } : null,
      experience: experienceEvidence ? {
        value: { min_months: facts.experienceMinMonths, max_months: facts.experienceMaxMonths, min_is_strict: facts.experienceMinIsStrict, max_is_strict: facts.experienceMaxIsStrict },
        evidence: experienceEvidence,
        source_url: sourceUrl,
      } : null,
      passing_years: facts.passingYears.map((year) => ({ value: year, evidence: evidenceForYear(description, year), source_url: sourceUrl })),
      required_skills: skillEvidence(facts.requiredSkills),
      preferred_skills: skillEvidence(facts.preferredSkills),
      risk_flags: risk.risk_flags,
    },
    posted_at: published.date,
    posted_at_precision: published.precision,
    job_status: 'active',
    first_seen_at: new Date(),
    last_seen_at: new Date(),
    last_verified_at: new Date(),
    content_hash: hash,
    observation_evidence: emailApplication?.evidence || null,
  };
}

module.exports = { evidenceExcerpt, mapProviderFields, normalizeAtsJob, normalizeLocation };
