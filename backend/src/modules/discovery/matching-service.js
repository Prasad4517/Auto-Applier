'use strict';

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  for (const key of ['name', 'skill', 'value', 'title', 'degree', 'institution', 'company', 'role']) {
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
    const values = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? [raw] : asArray(raw));
    return values.map(asText).filter(Boolean);
  });
}

function calculateMatch(profile, opportunity, type = 'job') {
  const isWalkIn = type === 'walkin';
  const requiredSkills = asArray(opportunity.required_skills).map(asText).filter(Boolean);
  const candidateSkills = valuesFromProfile(profile, ['skills']);
  const matchedSkills = requiredSkills.filter((required) => candidateSkills.some((candidate) => matchesTerm(candidate, required)));
  const missingSkills = requiredSkills.filter((required) => !matchedSkills.includes(required));
  const components = [];
  const notes = [];
  let hardIneligible = false;

  if (requiredSkills.length > 0) {
    components.push({ weight: isWalkIn ? 50 : 40, score: (matchedSkills.length / requiredSkills.length) * 100 });
  }

  const candidateExperience = Number.isInteger(profile?.total_experience_months)
    ? profile.total_experience_months
    : null;
  const minimumExperience = Number.isInteger(opportunity.experience_min_months)
    ? opportunity.experience_min_months
    : null;
  const maximumExperience = Number.isInteger(opportunity.experience_max_months)
    ? opportunity.experience_max_months
    : null;
  if (candidateExperience !== null && (minimumExperience !== null || maximumExperience !== null)) {
    let score = 100;
    if (minimumExperience !== null && candidateExperience < minimumExperience) {
      score = Math.max(0, 100 - ((minimumExperience - candidateExperience) / Math.max(minimumExperience, 1)) * 100);
      notes.push(`The stated minimum is ${minimumExperience} months; your profile has ${candidateExperience} months.`);
      if (opportunity.experience_min_is_strict) hardIneligible = true;
    }
    if (maximumExperience !== null && candidateExperience > maximumExperience) {
      if (opportunity.experience_max_is_strict) {
        score = 0;
        hardIneligible = true;
        notes.push(`The employer states a strict maximum of ${maximumExperience} months; your profile has ${candidateExperience} months.`);
      } else {
        score = Math.max(55, 100 - ((candidateExperience - maximumExperience) / Math.max(maximumExperience, 12)) * 25);
        notes.push(`Your profile is above the stated ${maximumExperience}-month range. Confirm eligibility with the recruiter.`);
      }
    }
    components.push({ weight: isWalkIn ? 20 : 25, score: Math.max(0, Math.min(score, 100)) });
  }

  const title = asText(opportunity.title || opportunity.job_title);
  const preferredRoles = valuesFromProfile(profile, ['preferred_roles', 'current_job_title']);
  if (title && preferredRoles.length > 0) {
    const exact = preferredRoles.some((role) => matchesTerm(title, role) || matchesTerm(role, title));
    const partial = preferredRoles.some((role) => normalize(title).split(' ').some((word) => word.length > 3 && normalize(role).includes(word)));
    components.push({ weight: 15, score: exact ? 100 : partial ? 60 : 20 });
  }

  const candidateLocations = [
    ...valuesFromProfile(profile, ['preferred_locations']),
    asText(profile?.current_location),
  ].filter(Boolean);
  const opportunityLocation = [opportunity.city, opportunity.state, opportunity.country]
    .map(asText).filter(Boolean);
  if (candidateLocations.length > 0 && opportunityLocation.length > 0) {
    const remote = /remote|anywhere|work from home/i.test(`${opportunity.work_mode || ''} ${opportunity.location || ''}`);
    const locationMatch = remote || candidateLocations.some((candidate) => opportunityLocation.some((location) => matchesTerm(candidate, location) || matchesTerm(location, candidate)));
    components.push({ weight: isWalkIn ? 15 : 10, score: locationMatch ? 100 : 20 });
    if (!locationMatch && !remote) notes.push('The opportunity location does not match your saved preferences.');
  }

  const requiredEducation = asArray(opportunity.education).map(asText).filter(Boolean);
  const candidateEducation = valuesFromProfile(profile, ['education']);
  if (requiredEducation.length > 0 && candidateEducation.length > 0) {
    const matched = requiredEducation.some((required) => candidateEducation.some((candidate) => matchesTerm(candidate, required) || matchesTerm(required, candidate)));
    components.push({ weight: isWalkIn ? 15 : 10, score: matched ? 100 : 20 });
    if (!matched) notes.push('Your saved education details do not match the stated education criteria.');
  }

  if (isWalkIn && Array.isArray(opportunity.passing_years) && opportunity.passing_years.length > 0) {
    const educationRecords = asArray(profile?.education);
    const candidateYears = [...new Set(educationRecords.flatMap((record) => {
      const raw = typeof record === 'object' && record !== null
        ? [record.passing_year, record.graduation_year, record.end_date, record.endYear]
        : [record];
      return raw.flatMap((value) => {
        if (Number.isInteger(value)) return [value];
        return [...String(value || '').matchAll(/\b(19|20)\d{2}\b/g)].map((match) => Number(match[0]));
      });
    }))];
    if (candidateYears.length > 0) {
      const yearMatch = candidateYears.some((year) => opportunity.passing_years.includes(year));
      components.push({ weight: 15, score: yearMatch ? 100 : 0 });
      if (!yearMatch) {
        notes.push(`The drive lists passing years ${opportunity.passing_years.join(', ')}; your saved education does not show a matching year.`);
        if (opportunity.graduation_years_are_strict) hardIneligible = true;
      }
    }
  }

  const weightTotal = components.reduce((total, component) => total + component.weight, 0);
  const score = weightTotal === 0
    ? null
    : Math.round(components.reduce((total, component) => total + component.weight * component.score, 0) / weightTotal);
  const eligibilityStatus = hardIneligible
    ? 'ineligible'
    : score === null
      ? 'unknown'
      : notes.length > 0 || (missingSkills.length > 0 && requiredSkills.length > 0)
        ? 'partially_eligible'
        : 'eligible';

  return {
    match_score: score,
    eligibility_status: eligibilityStatus,
    matched_skills: matchedSkills,
    missing_skills: missingSkills,
    explanation: notes.length > 0 ? notes.join(' ') : 'Matched using your confirmed profile details.',
  };
}

module.exports = { calculateMatch, matchesTerm, normalize };
