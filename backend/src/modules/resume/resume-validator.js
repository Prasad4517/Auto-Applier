'use strict';

const { resumeExtractionSchema } = require('./resume-schema');

function normalizedEvidence(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();
}

function evidenceIsPresent(text, evidence) {
  const normalizedText = normalizedEvidence(text);
  const normalizedQuote = normalizedEvidence(evidence);
  return normalizedQuote.length > 0 && normalizedText.includes(normalizedQuote);
}

function blankField() {
  return { value: null, confidence: null, evidence: null, source: null };
}

function validatedField(field, text, warnings, label, normalize = (value) => value.trim()) {
  if (!field || field.value === null || field.value === '') return blankField();
  if (field.source !== 'derived' && !evidenceIsPresent(text, field.evidence)) {
    warnings.push(`${label} was omitted because its evidence did not match the uploaded text.`);
    return blankField();
  }
  const value = normalize(field.value);
  if (!value) return blankField();
  return {
    value,
    confidence: field.confidence,
    evidence: field.evidence?.trim() || null,
    source: field.source,
  };
}

function normalizedSkillKey(value) {
  return value.toLocaleLowerCase('en').normalize('NFKC').replace(/[^a-z0-9+#]/g, '');
}

const SKILL_ALIASES = new Map([
  ['springboot', 'Spring Boot'],
  ['js', 'JavaScript'],
  ['javascript', 'JavaScript'],
  ['reactjs', 'React'],
  ['react', 'React'],
  ['nodejs', 'Node.js'],
  ['typescript', 'TypeScript'],
  ['postgresql', 'PostgreSQL'],
  ['postgres', 'PostgreSQL'],
  ['mysql', 'MySQL'],
  ['mongodb', 'MongoDB'],
  ['html5', 'HTML'],
  ['css3', 'CSS'],
]);

function normalizeSkillName(value) {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return SKILL_ALIASES.get(normalizedSkillKey(trimmed)) || trimmed;
}

function validatedItems(items, text, warnings, label, normalize = (value) => value.trim()) {
  const seen = new Set();
  const result = [];
  for (const item of items || []) {
    const value = normalize(item.value);
    if (!value || !evidenceIsPresent(text, item.evidence)) continue;
    const key = value.toLocaleLowerCase('en');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      value,
      confidence: item.confidence,
      evidence: item.evidence.trim(),
      source: item.source,
    });
  }
  if ((items || []).length > result.length) warnings.push(`${label} contained unsupported or duplicate entries that were removed.`);
  return result;
}

function validatedSkills(items, text, warnings, label) {
  const seen = new Set();
  const result = [];
  for (const item of items || []) {
    if (!evidenceIsPresent(text, item.evidence)) continue;
    const name = normalizeSkillName(item.name);
    const key = normalizedSkillKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item, raw_name: item.name.trim(), name, evidence: item.evidence.trim() });
  }
  if ((items || []).length > result.length) warnings.push(`${label} contained unsupported or duplicate entries that were removed.`);
  return result;
}

function parseResumeDate(value, text, label, warnings) {
  const validated = validatedField(value, text, warnings, label);
  const raw = validated.value;
  if (raw === null) return blankField();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    warnings.push(`${label} had an invalid date and was left blank.`);
    return blankField();
  }
  const [year, month] = raw.split('-').map(Number);
  const today = monthIndex(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1);
  if (monthIndex(year, month) > today) {
    warnings.push(`${label} was in the future and was left blank.`);
    return blankField();
  }
  return validated;
}

function validResumeDate(value) {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return true;
  const match = /^(\d{4})-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1
    && date.getUTCDate() === Number(match[3]);
}

function validatedResumeDate(field, text, label, warnings, allowFuture = false) {
  const validated = validatedField(field, text, warnings, label);
  if (validated.value === null) return blankField();
  if (!validResumeDate(validated.value)) {
    warnings.push(`${label} had an invalid date and was left blank.`);
    return blankField();
  }
  const [year, month] = validated.value.slice(0, 7).split('-').map(Number);
  const latestMonth = monthIndex(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1);
  if (!allowFuture && monthIndex(year, month) > latestMonth) {
    warnings.push(`${label} was in the future and was left blank.`);
    return blankField();
  }
  return validated;
}

function validatedUrl(field, text, warnings, label) {
  return validatedField(field, text, warnings, label, (value) => {
    try {
      const parsed = new URL(value.trim());
      return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : '';
    } catch (error) {
      return '';
    }
  });
}

function normalizedEmail(field, text, warnings) {
  return validatedField(field, text, warnings, 'Email', (value) => value.trim().toLowerCase());
}

function normalizedPhone(field, text, warnings) {
  return validatedField(field, text, warnings, 'Phone', (value) => {
    const trimmed = value.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return '';
    return `${trimmed.startsWith('+') ? '+' : ''}${digits}`;
  });
}

function monthIndex(year, month) {
  return year * 12 + month - 1;
}

function toPeriod(start, end) {
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  return [monthIndex(startYear, startMonth), monthIndex(endYear, endMonth)];
}

function unionMonthCount(periods) {
  if (periods.length === 0) return 0;
  const sorted = [...periods].sort((a, b) => a[0] - b[0]);
  let start = sorted[0][0];
  let end = sorted[0][1];
  let count = 0;
  for (const [nextStart, nextEnd] of sorted.slice(1)) {
    if (nextStart <= end + 1) {
      end = Math.max(end, nextEnd);
    } else {
      count += end - start + 1;
      start = nextStart;
      end = nextEnd;
    }
  }
  return count + end - start + 1;
}

function calculateExperience(workExperience, now = new Date()) {
  if (workExperience.length === 0) {
    return { total: null, fullTime: null, internship: null };
  }

  const today = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const totalPeriods = [];
  const fullTimePeriods = [];
  const internshipPeriods = [];
  let hasUnknownPeriod = false;
  let hasUnknownEmploymentType = false;
  for (const experience of workExperience) {
    const start = experience.start_date.value;
    const end = experience.is_current.value ? today : experience.end_date.value;
    if (!start || !end) {
      hasUnknownPeriod = true;
      continue;
    }
    const period = toPeriod(start, end);
    const type = experience.employment_type.value;
    if (type === 'internship') {
      internshipPeriods.push(period);
    } else {
      totalPeriods.push(period);
    }
    if (type === 'full_time') fullTimePeriods.push(period);
    if (type === null || type === 'unknown') hasUnknownEmploymentType = true;
  }

  return {
    total: hasUnknownPeriod ? null : unionMonthCount(totalPeriods),
    fullTime: hasUnknownPeriod || hasUnknownEmploymentType ? null : unionMonthCount(fullTimePeriods),
    internship: hasUnknownPeriod || hasUnknownEmploymentType ? null : unionMonthCount(internshipPeriods),
  };
}

function validateAndNormalizeExtraction(rawValue, parsedText) {
  const raw = resumeExtractionSchema.parse(rawValue);
  const warnings = [];
  const field = (value, label, normalizer) => validatedField(value, parsedText, warnings, label, normalizer);
  const personal = raw.personal_details;
  const workExperience = raw.work_experience.map((experience, index) => {
    const prefix = `Work experience ${index + 1}`;
    let startDate = parseResumeDate(experience.start_date, parsedText, `${prefix} start date`, warnings);
    let endDate = parseResumeDate(experience.end_date, parsedText, `${prefix} end date`, warnings);
    let isCurrent = experience.is_current;
    if (isCurrent.value !== null && !evidenceIsPresent(parsedText, isCurrent.evidence)) {
      isCurrent = { value: null, confidence: null, evidence: null, source: null };
    }
    if (isCurrent.value && endDate.value !== null) {
      warnings.push(`${prefix} was marked current and had an end date; the end date was cleared.`);
      endDate = blankField();
    }
    if (startDate.value && endDate.value && endDate.value < startDate.value) {
      warnings.push(`${prefix} had an end date before its start date; the end date was cleared.`);
      endDate = blankField();
    }
    const normalized = {
      company: field(experience.company, `${prefix} company`),
      title: field(experience.title, `${prefix} title`),
      employment_type: field(experience.employment_type, `${prefix} employment type`),
      start_date: startDate,
      end_date: endDate,
      is_current: isCurrent,
      responsibilities: validatedItems(experience.responsibilities, parsedText, warnings, `${prefix} responsibilities`),
      technologies: validatedSkills(experience.technologies, parsedText, warnings, `${prefix} technologies`),
    };
    const hasValue = normalized.company.value || normalized.title.value || normalized.start_date.value
      || normalized.end_date.value || normalized.responsibilities.length || normalized.technologies.length;
    return hasValue ? normalized : null;
  }).filter(Boolean);

  const experienceTotals = calculateExperience(workExperience);
  const education = raw.education.map((item, index) => {
    let passingYear = item.passing_year;
    if (passingYear.value !== null) {
      if (!evidenceIsPresent(parsedText, passingYear.evidence)) {
        passingYear = { value: null, confidence: null, evidence: null, source: null };
        warnings.push(`Education ${index + 1} passing year was omitted because its evidence was unavailable.`);
      } else if (passingYear.value > new Date().getUTCFullYear() + 8) {
        warnings.push(`Education ${index + 1} passing year was implausible and was left blank.`);
        passingYear = { ...passingYear, value: null, confidence: null, evidence: null, source: null };
      }
    }
    return {
      institution: field(item.institution, `Education ${index + 1} institution`),
      degree: field(item.degree, `Education ${index + 1} degree`),
      specialization: field(item.specialization, `Education ${index + 1} specialization`),
      passing_year: passingYear,
      grade: field(item.grade, `Education ${index + 1} grade`),
    };
  }).filter((item) => item.institution.value || item.degree.value || item.specialization.value || item.passing_year.value || item.grade.value);

  const projects = raw.projects.map((item, index) => ({
    name: field(item.name, `Project ${index + 1} name`),
    description: field(item.description, `Project ${index + 1} description`),
    project_url: validatedUrl(item.project_url, parsedText, warnings, `Project ${index + 1} URL`),
    technologies: validatedSkills(item.technologies, parsedText, warnings, `Project ${index + 1} technologies`),
  })).filter((item) => item.name.value || item.description.value || item.project_url.value || item.technologies.length);
  const certifications = raw.certifications.map((item, index) => {
    let issueDate = validatedResumeDate(item.issue_date, parsedText, `Certification ${index + 1} issue date`, warnings);
    let expirationDate = validatedResumeDate(item.expiration_date, parsedText, `Certification ${index + 1} expiration date`, warnings, true);
    if (issueDate.value && expirationDate.value && expirationDate.value < issueDate.value) {
      warnings.push(`Certification ${index + 1} expiration date was before its issue date and was left blank.`);
      expirationDate = blankField();
    }
    return {
      name: field(item.name, `Certification ${index + 1} name`),
      issuer: field(item.issuer, `Certification ${index + 1} issuer`),
      issue_date: issueDate,
      expiration_date: expirationDate,
    };
  }).filter((item) => item.name.value || item.issuer.value || item.issue_date.value || item.expiration_date.value);

  let email = normalizedEmail(personal.email, parsedText, warnings);
  if (email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
    warnings.push('Email did not pass validation and was left blank.');
    email = blankField();
  }
  const experienceField = (value) => ({
    value,
    confidence: value === null ? null : 1,
    evidence: value === null ? null : 'Calculated from dated work experience periods.',
    source: value === null ? null : 'derived',
  });

  return {
    schema_version: 2,
    personal_details: {
      full_name: field(personal.full_name, 'Full name'),
      email,
      phone: normalizedPhone(personal.phone, parsedText, warnings),
      location: field(personal.location, 'Location'),
      linkedin_url: validatedUrl(personal.linkedin_url, parsedText, warnings, 'LinkedIn URL'),
      github_url: validatedUrl(personal.github_url, parsedText, warnings, 'GitHub URL'),
      portfolio_url: validatedUrl(personal.portfolio_url, parsedText, warnings, 'Portfolio URL'),
    },
    headline: field(raw.headline, 'Headline'),
    professional_summary: field(raw.professional_summary, 'Professional summary'),
    current_job_title: field(raw.current_job_title, 'Current job title'),
    skills: validatedSkills(raw.skills, parsedText, warnings, 'Skills'),
    work_experience: workExperience,
    education,
    projects,
    certifications,
    preferred_roles: validatedItems(raw.preferred_roles, parsedText, warnings, 'Preferred roles'),
    preferred_locations: validatedItems(raw.preferred_locations, parsedText, warnings, 'Preferred locations'),
    suggested_roles: validatedItems(raw.suggested_roles, parsedText, warnings, 'Suggested roles'),
    calculated_experience: {
      total_experience_months: experienceField(experienceTotals.total),
      full_time_experience_months: experienceField(experienceTotals.fullTime),
      internship_experience_months: experienceField(experienceTotals.internship),
    },
    warnings: [...new Set(warnings)],
  };
}

module.exports = {
  calculateExperience,
  evidenceIsPresent,
  normalizeSkillName,
  validateAndNormalizeExtraction,
};
