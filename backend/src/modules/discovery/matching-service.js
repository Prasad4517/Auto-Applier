'use strict';

const JOB_WEIGHTS = Object.freeze({ skills: 35, experience: 25, role: 20, location: 10, education: 5, passing_year: 5 });
const WALKIN_WEIGHTS = Object.freeze({ skills: 40, experience: 20, role: 15, location: 10, education: 7.5, passing_year: 7.5 });
const GENERIC_ROLE_WORDS = new Set(['developer', 'engineer', 'programmer', 'specialist', 'professional', 'senior', 'junior', 'lead', 'principal', 'manager']);

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // A plain string is a single confirmed value, not an invalid list.
    }
    return [value.trim()];
  }
  return [];
}

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  for (const key of ['name', 'skill', 'value', 'title', 'degree', 'specialization', 'institution', 'company', 'role']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
  }
  return '';
}

function normalize(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function matchesTerm(candidate, requirement) {
  const left = normalize(candidate);
  const right = normalize(requirement);
  if (!left || !right) return false;
  if (left === right) return true;
  const escaped = right.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i').test(left);
}

function valuesFromProfile(profile, keys) {
  return keys.flatMap((key) => {
    const raw = profile?.[key];
    let values;
    if (Array.isArray(raw)) values = raw;
    else if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        values = Array.isArray(parsed) ? parsed : (raw.trim() ? [raw] : []);
      } catch {
        values = raw.trim() ? [raw] : [];
      }
    } else values = asArray(raw);
    return values.map(asText).filter(Boolean);
  });
}

function educationTerms(profile) {
  return asArray(profile?.education)
    .flatMap((record) => typeof record === 'string' ? [record] : [record?.degree, record?.specialization])
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
}

function passingYearsFromEducation(profile) {
  const records = asArray(profile?.education);
  const rawYears = records.flatMap((record) => {
    if (record && typeof record === 'object' && !Array.isArray(record)) {
      return [record.passing_year, record.graduation_year, record.passingYear, record.graduationYear];
    }
    return [record];
  });
  const years = rawYears.flatMap((value) => {
    if (Number.isInteger(value) && value >= 1900 && value <= 2100) return [value];
    if (typeof value === 'string') return [...value.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => Number(match[0]));
    return [];
  });
  return [...new Set(years)];
}

function integerValue(...values) {
  return values.find((value) => Number.isInteger(value)) ?? null;
}

function factList(...values) {
  for (const value of values) {
    const list = asArray(value).map(asText).filter(Boolean);
    if (list.length > 0) return list;
  }
  return [];
}

function uniqueTerms(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = normalize(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function yearList(...values) {
  let rawYears = [];
  for (const value of values) {
    const list = asArray(value);
    if (list.length > 0) {
      rawYears = list;
      break;
    }
  }
  return [...new Set(rawYears.flatMap((item) => {
    const raw = item && typeof item === 'object' ? item.value : item;
    if (Number.isInteger(raw) && raw >= 1900 && raw <= 2100) return [raw];
    if (typeof raw === 'string') return [...raw.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => Number(match[0]));
    return [];
  }))];
}

function component(dimension, weight, score, status, note = null) {
  return { dimension, weight, score, status, ...(note ? { note } : {}) };
}

function calculateMatch(profile = {}, opportunity = {}, type = 'job') {
  const weights = type === 'walkin' ? WALKIN_WEIGHTS : JOB_WEIGHTS;
  const components = [];
  const uncertainties = [];
  const strictFailures = [];

  const requiredSkills = uniqueTerms(factList(opportunity.required_skills, opportunity.requirements?.required_skills));
  const candidateSkills = valuesFromProfile(profile, ['skills']);
  const matchedSkills = requiredSkills.filter((required) => candidateSkills.some((candidate) => matchesTerm(candidate, required)));
  const missingSkills = candidateSkills.length > 0 ? requiredSkills.filter((required) => !matchedSkills.includes(required)) : [];
  if (requiredSkills.length > 0) {
    if (candidateSkills.length === 0) {
      const note = 'Required skills are listed, but your confirmed profile has no skill data to compare.';
      components.push(component('skills', weights.skills, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      const score = Math.round((matchedSkills.length / requiredSkills.length) * 100);
      const status = score === 100 ? 'matched' : score > 0 ? 'partial' : 'mismatch';
      components.push(component('skills', weights.skills, score, status,
        missingSkills.length ? `Profile does not list: ${missingSkills.join(', ')}.` : null));
    }
  }

  const candidateExperience = Number.isInteger(profile?.total_experience_months) && profile.total_experience_months >= 0
    ? profile.total_experience_months
    : null;
  const minimumExperience = integerValue(opportunity.experience_min_months, opportunity.requirements?.experience_min_months);
  const maximumExperience = integerValue(opportunity.experience_max_months, opportunity.requirements?.experience_max_months);
  if (minimumExperience !== null || maximumExperience !== null) {
    if (minimumExperience !== null && maximumExperience !== null && minimumExperience > maximumExperience) {
      const note = 'The posting contains a conflicting experience range, so this requirement cannot be evaluated safely.';
      components.push(component('experience', weights.experience, null, 'unknown', note));
      uncertainties.push(note);
    } else if (candidateExperience === null) {
      const note = 'The posting has an experience range, but your confirmed profile does not include total experience.';
      components.push(component('experience', weights.experience, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      let score = 100;
      let status = 'matched';
      let note = null;
      if (minimumExperience !== null && candidateExperience < minimumExperience) {
        score = Math.max(0, 100 - ((minimumExperience - candidateExperience) / Math.max(minimumExperience, 1)) * 100);
        status = 'partial';
        note = `The stated minimum is ${minimumExperience} months; your profile has ${candidateExperience} months.`;
        if (opportunity.experience_min_is_strict === true || opportunity.requirements?.experience_min_is_strict === true) {
          strictFailures.push(`Strict minimum experience is ${minimumExperience} months; profile has ${candidateExperience} months.`);
        }
      }
      if (maximumExperience !== null && candidateExperience > maximumExperience) {
        if (opportunity.experience_max_is_strict === true || opportunity.requirements?.experience_max_is_strict === true) {
          score = 0;
          status = 'mismatch';
          note = `The employer states a strict maximum of ${maximumExperience} months; your profile has ${candidateExperience} months.`;
          strictFailures.push(`Strict maximum experience is ${maximumExperience} months; profile has ${candidateExperience} months.`);
        } else {
          score = Math.max(55, 100 - ((candidateExperience - maximumExperience) / Math.max(maximumExperience, 12)) * 25);
          status = 'partial';
          note = `Your profile is above the stated ${maximumExperience}-month range. Confirm eligibility with the recruiter.`;
        }
      }
      components.push(component('experience', weights.experience, Math.round(Math.max(0, Math.min(score, 100))), status, note));
    }
  }

  const title = asText(opportunity.title || opportunity.job_title);
  const candidateRoles = valuesFromProfile(profile, ['preferred_roles', 'current_job_title']);
  if (title) {
    if (candidateRoles.length === 0) {
      const note = 'The role is listed, but your confirmed profile has no current or preferred role to compare.';
      components.push(component('role', weights.role, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      const exact = candidateRoles.some((role) => matchesTerm(title, role) || matchesTerm(role, title));
      const titleWords = new Set(normalize(title).split(' ').filter((word) => word.length > 3 && !GENERIC_ROLE_WORDS.has(word)));
      const partial = candidateRoles.some((role) => normalize(role).split(' ').some((word) => titleWords.has(word) && word.length > 3 && !GENERIC_ROLE_WORDS.has(word)));
      const score = exact ? 100 : partial ? 60 : 20;
      components.push(component('role', weights.role, score, exact ? 'matched' : partial ? 'partial' : 'mismatch',
        exact ? null : 'The listed role differs from your current and preferred roles.'));
    }
  }

  const candidateLocations = [
    ...valuesFromProfile(profile, ['preferred_locations']),
    asText(profile?.current_location),
  ].filter(Boolean);
  const opportunityLocation = [opportunity.city, opportunity.state, opportunity.country, opportunity.location]
    .map(asText).filter(Boolean);
  const isRemote = /remote|anywhere|work from home|work from anywhere/i.test(`${asText(opportunity.work_mode)} ${asText(opportunity.location)}`);
  if (opportunityLocation.length > 0 || isRemote) {
    if (isRemote) {
      components.push(component('location', weights.location, 100, 'matched', 'The role is marked as remote.'));
    } else if (candidateLocations.length === 0) {
      const note = 'The posting has a location, but your confirmed profile has no saved location preference or current location.';
      components.push(component('location', weights.location, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      const locationMatch = candidateLocations.some((candidate) => opportunityLocation.some((location) => matchesTerm(candidate, location) || matchesTerm(location, candidate)));
      components.push(component('location', weights.location, locationMatch ? 100 : 20, locationMatch ? 'matched' : 'mismatch',
        locationMatch ? null : 'The opportunity location does not match your saved preferences or current location.'));
    }
  }

  const requiredEducation = uniqueTerms(factList(opportunity.education, opportunity.requirements?.education));
  const candidateEducation = educationTerms(profile);
  if (requiredEducation.length > 0) {
    if (candidateEducation.length === 0) {
      const note = 'Education criteria are listed, but your confirmed profile has no degree or specialization to compare.';
      components.push(component('education', weights.education, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      const educationMatch = requiredEducation.some((required) => candidateEducation.some((candidate) => matchesTerm(candidate, required) || matchesTerm(required, candidate)));
      components.push(component('education', weights.education, educationMatch ? 100 : 20, educationMatch ? 'matched' : 'mismatch',
        educationMatch ? null : 'Your saved degree and specialization do not match the stated education criteria.'));
    }
  }

  const opportunityYears = yearList(opportunity.passing_years, opportunity.requirements?.passing_years);
  if (opportunityYears.length > 0) {
    const candidateYears = passingYearsFromEducation(profile);
    const strictYears = opportunity.graduation_years_are_strict === true || opportunity.requirements?.graduation_years_are_strict === true;
    if (candidateYears.length === 0) {
      const note = `The posting mentions passing years ${opportunityYears.join(', ')}, but your confirmed education has no passing year.`;
      components.push(component('passing_year', weights.passing_year, null, 'unknown', note));
      uncertainties.push(note);
    } else {
      const yearMatch = candidateYears.some((year) => opportunityYears.includes(year));
      const score = yearMatch ? 100 : strictYears ? 0 : 50;
      const note = yearMatch ? null : `The posting mentions passing years ${opportunityYears.join(', ')}; your saved education shows ${candidateYears.join(', ')}.`;
      components.push(component('passing_year', weights.passing_year, score, yearMatch ? 'matched' : strictYears ? 'mismatch' : 'partial', note));
      if (!yearMatch && strictYears) strictFailures.push(`Strict passing year is ${opportunityYears.join(' or ')}; profile shows ${candidateYears.join(', ')}.`);
    }
  }

  const applicableWeight = components.reduce((total, item) => total + item.weight, 0);
  const evaluatedComponents = components.filter((item) => item.score !== null);
  const evaluatedWeight = evaluatedComponents.reduce((total, item) => total + item.weight, 0);
  const score = evaluatedWeight === 0
    ? null
    : Math.round(evaluatedComponents.reduce((total, item) => total + item.weight * item.score, 0) / evaluatedWeight);
  const coverageScore = applicableWeight === 0 ? 0 : Math.round((evaluatedWeight / applicableWeight) * 100);
  const eligibilityStatus = strictFailures.length > 0
    ? 'ineligible'
    : score === null
      ? 'unknown'
      : components.some((item) => item.status === 'unknown' || item.status === 'partial' || item.status === 'mismatch')
        ? 'partially_eligible'
        : 'eligible';
  const explanations = [...strictFailures, ...components.map((item) => item.note).filter(Boolean)];

  return {
    match_score: score,
    coverage_score: coverageScore,
    eligibility_status: eligibilityStatus,
    matched_skills: matchedSkills,
    missing_skills: missingSkills,
    components,
    strict_failures: strictFailures,
    uncertainties,
    explanation: explanations.length > 0 ? explanations.join(' ') : 'Matched using your confirmed profile details.',
  };
}

module.exports = { calculateMatch, matchesTerm, normalize, passingYearsFromEducation };
