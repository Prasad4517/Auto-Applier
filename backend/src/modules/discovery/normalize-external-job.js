'use strict';

const crypto = require('node:crypto');
const { extractJobFacts, stripMarkup } = require('./job-extraction');
const { parsePublishedAt, safeHttpUrl } = require('./providers/provider-utils');
const { assessJobRisk } = require('./risk-assessment');
const { isBlockedHost } = require('./content-extractor');

function safeExternalUrl(value) {
  const safe = safeHttpUrl(value);
  if (!safe) return null;
  try {
    const url = new URL(safe);
    return url.protocol === 'https:' && !isBlockedHost(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

function sourceNameFor(source) {
  const hash = crypto.createHash('sha256').update(source.source_key || source.source_type).digest('hex').slice(0, 12);
  return `${source.source_type}:${hash}`.slice(0, 100);
}

function normalizeLocation(value) {
  const clean = stripMarkup(value).slice(0, 500);
  const parts = clean.split(',').map((part) => part.trim()).filter(Boolean);
  return {
    city: parts[0]?.slice(0, 100) || null,
    state: parts.length > 1 ? parts.slice(1, -1).join(', ').slice(0, 100) || parts.at(-1).slice(0, 100) : null,
  };
}

function evidence(text, value) {
  if (!value) return null;
  const clean = String(value).trim().slice(0, 255);
  const index = String(text || '').toLowerCase().indexOf(clean.toLowerCase());
  if (index < 0) return { value: clean, source_field: 'provider_structured_field' };
  return { value: clean, evidence: String(text).slice(Math.max(0, index - 70), Math.min(String(text).length, index + clean.length + 70)).trim().slice(0, 500) };
}

function extractApplicationUrl(text) {
  const content = stripMarkup(text);
  const matches = content.match(/https?:\/\/[^\s<>"']+/gi) || [];
  for (const candidate of matches) {
    const clean = candidate.replace(/[),.;\]}]+$/, '');
    const index = content.indexOf(candidate);
    const context = content.slice(Math.max(0, index - 100), Math.min(content.length, index + candidate.length + 100));
    let path = '';
    try { path = new URL(clean).pathname; } catch { continue; }
    if (/(?:apply|application|job link|career portal|submit|register)/i.test(context)
        || /\/(?:apply|application|careers?|jobs?)(?:\/|\?|$)/i.test(path)) return clean;
  }
  return null;
}

function mapExternalFields(raw, source) {
  if (source.source_type === 'jooble') {
    return {
      id: raw.id,
      title: raw.title,
      company: raw.company,
      description: raw.snippet,
      location: raw.location,
      sourceUrl: raw.link,
      applicationUrl: raw.link,
      publishedAt: raw.updated,
      salary: raw.salary,
      employmentType: raw.type,
    };
  }
  if (source.source_type === 'rss') {
    return {
      id: raw.id || raw.guid || raw.link,
      title: raw.title,
      company: raw.company || source.company_name,
      description: raw.description,
      location: raw.location,
      sourceUrl: raw.link,
      applicationUrl: raw.applicationUrl || raw.applyUrl || raw.link,
      publishedAt: raw.publishedAt || raw.pubDate,
      salary: raw.salary,
      employmentType: raw.employmentType,
    };
  }
  if (source.source_type === 'hacker_news') {
    const description = stripMarkup(raw.text || raw.description || '');
    const firstLine = description.split(/\r?\n/).find((line) => line.trim()) || '';
    const heading = /^(.{2,100}?)\s*(?:\||[-–—:])\s*(.{2,160}?)(?:\s*(?:\||[-–—:])\s*(.{2,100}))?$/.exec(firstLine.trim());
    return {
      id: raw.id,
      title: heading?.[2] || raw.title,
      company: raw.company || heading?.[1],
      description,
      location: raw.location || heading?.[3] || '',
      sourceUrl: raw.url || `https://news.ycombinator.com/item?id=${encodeURIComponent(raw.id)}`,
      applicationUrl: raw.applicationUrl || extractApplicationUrl(description),
      publishedAt: raw.publishedAt || null,
      salary: null,
      employmentType: null,
      verificationStatus: 'pending_review',
    };
  }
  return null;
}

function normalizeExternalJob(raw, source) {
  const mapped = mapExternalFields(raw, source);
  if (!mapped) return null;
  const title = stripMarkup(mapped.title).slice(0, 255);
  const companyName = stripMarkup(mapped.company).slice(0, 255);
  const sourceUrl = safeExternalUrl(mapped.sourceUrl);
  const applicationUrl = safeExternalUrl(mapped.applicationUrl);
  const description = stripMarkup(mapped.description).slice(0, 100000);
  if (!title || !companyName || !sourceUrl || description.length < 80) return null;

  const facts = extractJobFacts(description);
  const location = normalizeLocation(mapped.location);
  const published = parsePublishedAt(mapped.publishedAt);
  const email = facts.emailApplication;
  const sourceName = sourceNameFor(source);
  const externalId = String(mapped.id || sourceUrl).slice(0, 255);
  const fingerprint = crypto.createHash('sha256')
    .update(`${title.toLowerCase()}|${companyName.toLowerCase()}|${location.city || ''}|${description.toLowerCase()}`)
    .digest('hex');
  const risk = assessJobRisk({
    description,
    hrEmail: email?.email || null,
    sourceUrl,
    sourceType: source.source_type,
  });

  return {
    title,
    company_name: companyName,
    description,
    requirements: {
      passing_years: facts.passingYears,
      graduation_years_are_strict: facts.graduationYearsAreStrict,
      experience_min_months: facts.experienceMinMonths,
      experience_max_months: facts.experienceMaxMonths,
      application_source: source.source_key,
    },
    required_skills: facts.requiredSkills,
    preferred_skills: facts.preferredSkills,
    experience_min_months: facts.experienceMinMonths,
    experience_max_months: facts.experienceMaxMonths,
    experience_min_is_strict: facts.experienceMinIsStrict,
    experience_max_is_strict: facts.experienceMaxIsStrict,
    salary_currency: 'INR',
    employment_type: stripMarkup(mapped.employmentType).slice(0, 50) || null,
    work_mode: /remote|work from home|anywhere/i.test(mapped.location || '') ? 'remote' : null,
    city: location.city,
    state: location.state,
    country: source.country || null,
    source_name: sourceName,
    source_job_id: externalId,
    source_url: sourceUrl.slice(0, 1000),
    source_urls: [sourceUrl],
    fingerprint,
    application_method: email ? 'email' : (applicationUrl ? 'website' : 'unknown'),
    hr_email: email?.email || null,
    email_application_evidence: email?.evidence?.slice(0, 500) || null,
    application_url: applicationUrl?.slice(0, 1000) || null,
    salary_text: stripMarkup(mapped.salary).slice(0, 255) || null,
    verification_status: mapped.verificationStatus || 'verified_from_source',
    risk_status: risk.risk_status,
    risk_flags: risk.risk_flags,
    field_evidence: {
      title: evidence(description, title),
      company_name: evidence(description, companyName),
      location: evidence(description, mapped.location),
      posted_at: evidence(description, mapped.publishedAt),
      hr_email: email ? { value: email.email, evidence: email.evidence, source_url: sourceUrl } : null,
      application_url: applicationUrl ? evidence(description, applicationUrl) : null,
      required_skills: facts.requiredSkills.map((skill) => evidence(description, skill)).filter(Boolean),
      preferred_skills: facts.preferredSkills.map((skill) => evidence(description, skill)).filter(Boolean),
      risk_flags: risk.risk_flags,
    },
    posted_at: published.date,
    posted_at_precision: published.precision,
    first_seen_at: new Date(),
    last_seen_at: new Date(),
    last_verified_at: mapped.verificationStatus === 'pending_review' ? null : new Date(),
    job_status: 'active',
    content_hash: crypto.createHash('sha256').update(description).digest('hex'),
    observation_evidence: email?.evidence || null,
  };
}

module.exports = { extractApplicationUrl, mapExternalFields, normalizeExternalJob };
