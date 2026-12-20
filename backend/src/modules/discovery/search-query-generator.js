'use strict';

const DEFAULT_ROLES = Object.freeze([
  'Software Developer',
  'Software Engineer',
  'Java Developer',
  'Backend Developer',
  'Frontend Developer',
  'Full Stack Developer',
  'React Developer',
  'Node.js Developer',
  'Data Analyst',
  'QA Engineer',
  'DevOps Engineer',
  'Business Analyst',
]);

const EMAIL_PHRASES = Object.freeze([
  '"send your resume"',
  '"share your CV"',
  '"apply via email"',
]);

const DRIVE_PHRASES = Object.freeze([
  '"walk-in drive"',
  '"walk-in interview"',
  '"off campus drive"',
]);

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function textValue(value) {
  let text = '';
  if (typeof value === 'string') {
    text = value;
  } else if (value && typeof value === 'object') {
    text = ['name', 'title', 'role', 'skill'].map((key) => value[key])
      .find((item) => typeof item === 'string' && item.trim()) || '';
  }
  return text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b(?:site|filetype|intitle|inurl|before|after):\S*/gi, ' ')
    .replace(/["'`(){}\[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function uniqueValues(values, limit = 100) {
  const output = [];
  const seen = new Set();
  for (const value of values) {
    const clean = textValue(value);
    const key = clean.toLocaleLowerCase('en');
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    output.push(clean);
    if (output.length >= limit) break;
  }
  return output;
}

function experienceBand(months) {
  if (!Number.isSafeInteger(months) || months < 0) return null;
  if (months < 12) return 'entry level';
  if (months < 36) return '1-3 years experience';
  if (months < 72) return '3-6 years experience';
  return '6+ years experience';
}

function buildSearchQueries(profiles, limit, runNumber = 0) {
  const maximum = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 50) : 0;
  if (maximum === 0) return [];

  const safeProfiles = Array.isArray(profiles) ? profiles : [];
  const profileRoles = safeProfiles.flatMap((profile) => [
    profile?.current_job_title,
    ...arrayValue(profile?.preferred_roles),
  ]);
  const roles = uniqueValues(profileRoles);
  for (const role of DEFAULT_ROLES) {
    if (roles.length >= Math.max(4, Math.ceil(maximum / 2))) break;
    if (!roles.some((existing) => existing.toLocaleLowerCase('en') === role.toLocaleLowerCase('en'))) roles.push(role);
  }

  const skills = uniqueValues(safeProfiles.flatMap((profile) => arrayValue(profile?.skills)));
  const experienceBands = uniqueValues(safeProfiles
    .map((profile) => experienceBand(profile?.total_experience_months))
    .filter(Boolean));

  const queries = [];
  const add = (kind, query) => {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (normalized && normalized.length <= 400
        && !queries.some((item) => item.query.toLocaleLowerCase('en') === normalized.toLocaleLowerCase('en'))) {
      queries.push({ kind, query: normalized });
    }
  };

  const broadQueries = [
    { kind: 'email_job', query: 'India current job vacancy "send resume" recruiter email apply' },
    { kind: 'walkin_drive', query: 'India upcoming walk-in interview drive off-campus hiring' },
  ];
  for (const item of broadQueries.slice(0, maximum)) add(item.kind, item.query);

  const roleGroups = roles.map((role, index) => ([
    { kind: 'email_job', query: `India "${role}" ${EMAIL_PHRASES[index % EMAIL_PHRASES.length]} recruiter hiring` },
    { kind: 'walkin_drive', query: `India "${role}" ${DRIVE_PHRASES[index % DRIVE_PHRASES.length]}` },
  ]));
  const skillGroups = skills.map((skill, index) => ([
    { kind: 'email_job', query: `India "${skill}" job hiring email recruiter resume` },
    { kind: 'walkin_drive', query: `India "${skill}" ${DRIVE_PHRASES[index % DRIVE_PHRASES.length]}` },
  ]));
  const experienceGroups = experienceBands.map((band, index) => ([
    { kind: 'email_job', query: `India ${band} jobs "send your resume" recruiter email` },
    { kind: 'walkin_drive', query: `India ${band} ${DRIVE_PHRASES[index % DRIVE_PHRASES.length]}` },
  ]));

  const groups = [roleGroups, skillGroups, experienceGroups].filter((group) => group.length > 0);
  const runOffset = Number.isSafeInteger(runNumber) && runNumber > 0 ? runNumber : 0;
  const positions = groups.map((group) => runOffset % group.length);
  const traversed = groups.map(() => 0);
  while (queries.length < maximum && groups.some((group, index) => traversed[index] < group.length)) {
    for (let groupIndex = 0; groupIndex < groups.length && queries.length < maximum; groupIndex += 1) {
      const group = groups[groupIndex];
      if (traversed[groupIndex] >= group.length) continue;
      const selected = group[positions[groupIndex] % group.length];
      positions[groupIndex] += 1;
      traversed[groupIndex] += 1;
      for (const item of selected) {
        if (queries.length >= maximum) break;
        add(item.kind, item.query);
      }
    }
  }

  return queries.slice(0, maximum);
}

module.exports = { buildSearchQueries, DEFAULT_ROLES, experienceBand, textValue };
