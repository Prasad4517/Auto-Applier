'use strict';

const crypto = require('node:crypto');
const {
  DISCOVERY_QUERY_CANDIDATE_POOL_MAX,
  EMAIL_INTENT_QUERY_TEMPLATES,
} = require('../../constants/discovery-constants');

const DEFAULT_ROLES = Object.freeze([
  'Software Developer', 'Software Engineer', 'Java Developer', 'Backend Developer',
  'Frontend Developer', 'Full Stack Developer', 'React Developer', 'Node.js Developer',
  'Data Analyst', 'QA Engineer', 'DevOps Engineer', 'Business Analyst',
]);

const EMAIL_PHRASES = EMAIL_INTENT_QUERY_TEMPLATES;
const DRIVE_PHRASES = Object.freeze(['"walk-in drive"', '"walk-in interview"', '"off-campus drive"']);

const ROLE_SYNONYMS = Object.freeze({
  'java developer': ['Java Software Engineer', 'JVM Developer'],
  'backend developer': ['Backend Engineer', 'Server-side Developer'],
  'software developer': ['Software Engineer', 'Application Developer'],
  'frontend developer': ['Frontend Engineer', 'UI Developer'],
  'full stack developer': ['Full Stack Engineer', 'Full-stack Software Developer'],
  'data analyst': ['Business Data Analyst', 'Analytics Analyst'],
  'qa engineer': ['Quality Assurance Engineer', 'Software Test Engineer'],
  'devops engineer': ['Platform Engineer', 'Cloud DevOps Engineer'],
});

const SKILL_SYNONYMS = Object.freeze({
  javascript: ['JavaScript', 'JS'],
  typescript: ['TypeScript', 'TS'],
  'spring boot': ['Spring Boot', 'Java Spring'],
  react: ['React', 'React.js'],
  'node.js': ['Node.js', 'Node JS'],
  sql: ['SQL', 'relational database'],
});

const ROLE_TERMS = new Set([
  'java', 'python', 'javascript', 'typescript', 'react', 'node.js', 'software', 'backend', 'frontend',
  'full', 'stack', 'data', 'qa', 'quality', 'assurance', 'devops', 'cloud', 'platform', 'site',
  'reliability', 'sre', 'test', 'testing', 'automation', 'mobile', 'android', 'ios', 'database',
  'business', 'systems', 'application', 'web', 'product', 'project', 'network', 'security', 'machine',
  'learning', 'ai', 'ux', 'ui', 'support', 'sales', 'marketing', 'finance', 'human', 'resources',
  'operations', 'senior', 'junior', 'principal', 'associate', 'lead', 'staff', 'graduate', 'entry',
  'developer', 'engineer', 'analyst', 'scientist', 'architect', 'tester', 'consultant', 'administrator',
  'designer', 'manager', 'specialist', 'intern', 'recruiter', 'coordinator', 'technician', 'director',
]);

const SAFE_SKILLS = Object.freeze([
  'JavaScript', 'TypeScript', 'Java', 'Python', 'C++', 'C#', '.NET', 'Node.js', 'React', 'Spring Boot',
  'Spring', 'SQL', 'MySQL', 'MariaDB', 'PostgreSQL', 'MongoDB', 'Redis', 'AWS', 'Azure', 'GCP', 'Docker',
  'Kubernetes', 'Linux', 'Git', 'HTML', 'CSS', 'REST API', 'GraphQL', 'Kafka', 'Selenium', 'JUnit',
  'Jest', 'Ruby', 'Go', 'Rust', 'Scala', 'PHP', 'Android', 'iOS', 'Machine Learning', 'Data Analysis',
  'Power BI', 'Tableau', 'Excel', 'Terraform', 'CI/CD', 'Microservices', 'React Native', 'Next.js',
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
  if (typeof value === 'string') text = value;
  else if (value && typeof value === 'object') {
    text = ['name', 'title', 'role', 'skill', 'city', 'state', 'location']
      .map((key) => value[key])
      .find((item) => typeof item === 'string' && item.trim()) || '';
  }
  text = text.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b(?:site|filetype|intitle|inurl|before|after):\S*/gi, ' ')
    .replace(/["'`(){}\[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || /(?:https?:\/\/|www\.|@|\b\S+\.com\b)/i.test(text)) return '';
  const digitCount = (text.match(/\d/g) || []).length;
  if (digitCount >= 7) return '';
  return text.slice(0, 80);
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

function safeRole(value) {
  const clean = textValue(value);
  if (!clean) return '';
  const tokens = clean.match(/[\p{L}\p{N}+#.]+/gu) || [];
  const safe = tokens.filter((token) => ROLE_TERMS.has(token.toLocaleLowerCase('en')));
  const roleNouns = new Set(['developer', 'engineer', 'analyst', 'scientist', 'architect', 'tester', 'consultant', 'administrator', 'designer', 'manager', 'specialist', 'intern', 'recruiter', 'coordinator', 'technician', 'director']);
  const lastRoleIndex = safe.findLastIndex((token) => roleNouns.has(token.toLocaleLowerCase('en')));
  if (lastRoleIndex < 0) return '';
  return safe.slice(Math.max(0, lastRoleIndex - 4), lastRoleIndex + 1).join(' ').slice(0, 80);
}

function safeRoles(values) {
  return uniqueValues(values.flatMap((value) => (typeof value === 'string' ? value.split(/[;,|]/) : [value]).map(safeRole)), 8);
}

function safeSkills(values) {
  const output = [];
  const seen = new Set();
  for (const value of values) {
    const candidate = textValue(value);
    if (!candidate) continue;
    for (const skill of SAFE_SKILLS) {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'iu');
      if (pattern.test(candidate)) {
        const key = skill.toLocaleLowerCase('en');
        if (!seen.has(key)) {
          seen.add(key);
          output.push(skill);
        }
      }
    }
  }
  return output;
}

function safeLocation(value) {
  const clean = textValue(value);
  if (!clean || /\d|\b(?:road|street|lane|flat|apartment|floor|near|plot|house|building|pin|postal|residence|colony|society)\b/i.test(clean)) return '';
  return clean.split(',').map((part) => part.trim()).filter(Boolean).slice(0, 2).join(', ').slice(0, 80);
}

function experienceBand(months) {
  if (!Number.isSafeInteger(months) || months < 0 || months > 1200) return null;
  if (months < 12) return 'entry level';
  if (months < 36) return '1-3 years experience';
  if (months < 72) return '3-6 years experience';
  return '6+ years experience';
}

function graduationYears(profile) {
  const values = [
    ...arrayValue(profile?.graduation_years),
    ...arrayValue(profile?.education).flatMap((entry) => {
      if (typeof entry === 'number') return [entry];
      if (typeof entry === 'string') return [entry];
      if (!entry || typeof entry !== 'object') return [];
      return [entry.passing_year, entry.passout_year, entry.graduation_year, entry.completion_year, entry.end_year];
    }),
  ];
  const years = new Set();
  for (const value of values) {
    const candidates = typeof value === 'number' ? [String(value)] : (typeof value === 'string' ? value.match(/\b(?:19|20|21)\d{2}\b/g) || [] : []);
    for (const candidate of candidates) {
      const year = Number(candidate);
      if (year >= 1980 && year <= 2150) years.add(year);
    }
  }
  return [...years].sort((a, b) => a - b).slice(0, 3);
}

function criteriaForProfile(profile) {
  const roles = safeRoles([profile?.current_job_title, ...arrayValue(profile?.preferred_roles)]);
  const skills = safeSkills(arrayValue(profile?.skills));
  const locations = uniqueValues([safeLocation(profile?.current_location), ...arrayValue(profile?.preferred_locations).map(safeLocation)], 8);
  return {
    roles,
    skills,
    experienceBand: experienceBand(profile?.total_experience_months),
    locations,
    graduationYears: graduationYears(profile),
  };
}

function buildCandidateCohorts(profiles, maximum = 200) {
  const cohorts = new Map();
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    const criteria = criteriaForProfile(profile);
    if (!criteria.roles.length && !criteria.skills.length && !criteria.locations.length
        && !criteria.experienceBand && !criteria.graduationYears.length) continue;
    const canonicalCriteria = {
      roles: criteria.roles.map((item) => item.toLocaleLowerCase('en')).sort(),
      skills: criteria.skills.map((item) => item.toLocaleLowerCase('en')).sort(),
      experienceBand: criteria.experienceBand,
      locations: criteria.locations.map((item) => item.toLocaleLowerCase('en')).sort(),
      graduationYears: criteria.graduationYears,
    };
    const cohortHash = crypto.createHash('sha256').update(JSON.stringify(canonicalCriteria)).digest('hex');
    const existing = cohorts.get(cohortHash);
    if (existing) existing.memberCount += 1;
    else if (cohorts.size < maximum) cohorts.set(cohortHash, { ...criteria, cohortHash, memberCount: 1 });
  }
  return [...cohorts.values()];
}

function synonymsForRole(role) {
  const synonyms = ROLE_SYNONYMS[role.toLocaleLowerCase('en')] || [];
  return uniqueValues([role, ...synonyms], 3);
}

function synonymsForSkill(skill) {
  return uniqueValues(SKILL_SYNONYMS[skill.toLocaleLowerCase('en')] || [skill], 3);
}

function buildSearchQueries(profiles, limit, runNumber = 0, companySources = []) {
  const maximum = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, DISCOVERY_QUERY_CANDIDATE_POOL_MAX) : 0;
  if (!maximum) return [];
  const cohorts = buildCandidateCohorts(profiles);
  const queries = new Map();
  const add = (kind, query, cohort, basePriority, metadata = {}) => {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length > 400) return;
    const key = normalized.toLocaleLowerCase('en').replace(/["']/g, '').replace(/\s+/g, ' ').trim();
    const priority = basePriority + Math.min(20, Math.max(0, (cohort?.memberCount || 0) - 1) * 2);
    const existing = queries.get(key);
    if (!existing || priority > existing.priority) {
      queries.set(key, {
        kind,
        query: normalized,
        cohortHash: cohort?.cohortHash || null,
        cohortSize: cohort?.memberCount || 0,
        priority,
        newBoard: metadata.newBoard === true,
      });
    }
  };

  add('email_job', `India current job vacancy ${EMAIL_PHRASES[0]} recruiter email`, null, 95);
  add('email_job', `India current job vacancy ${EMAIL_PHRASES[1]} hiring`, null, 92);
  add('walkin_drive', `India upcoming ${DRIVE_PHRASES[0]} hiring`, null, 90);
  add('walkin_drive', `India upcoming ${DRIVE_PHRASES[1]} software hiring`, null, 88);
  add('career_page', 'India company careers page current job openings hiring', null, 65);
  add('ats_board', 'India current jobs Greenhouse Lever Ashby careers board', null, 62);
  add('remote', 'India remote hybrid jobs hiring current openings', null, 58);

  const roleCandidates = [];
  const skillCandidates = [];
  const locationCandidates = [];
  const experienceCandidates = [];
  const graduationCandidates = [];
  for (const cohort of cohorts) {
    for (const role of cohort.roles.slice(0, 4)) {
      const synonyms = synonymsForRole(role);
      const roleText = synonyms.map((item) => `"${item}"`).join(' OR ');
      roleCandidates.push({ cohort, role, roleText });
    }
    for (const skill of cohort.skills.slice(0, 4)) {
      const synonyms = synonymsForSkill(skill);
      skillCandidates.push({ cohort, skill, skillText: synonyms.map((item) => `"${item}"`).join(' OR ') });
    }
    for (const location of cohort.locations.slice(0, 3)) locationCandidates.push({ cohort, location });
    if (cohort.experienceBand) experienceCandidates.push({ cohort, band: cohort.experienceBand });
    for (const year of cohort.graduationYears) graduationCandidates.push({ cohort, year });
  }

  for (const item of roleCandidates) {
    add('email_job', `India ${item.roleText} hiring ${EMAIL_PHRASES[0]}`, item.cohort, 100);
    add('walkin_drive', `India ${item.roleText} ${DRIVE_PHRASES[0]}`, item.cohort, 98);
    add('career_page', `India ${item.roleText} company careers job openings`, item.cohort, 72);
    add('ats_board', `India ${item.roleText} jobs Greenhouse Lever Ashby`, item.cohort, 70);
    add('remote', `India remote hybrid ${item.roleText} jobs`, item.cohort, 66);
  }
  for (const item of skillCandidates) {
    add('skill', `India ${item.skillText} jobs hiring ${EMAIL_PHRASES[1]}`, item.cohort, 76);
    add('walkin_drive', `India ${item.skillText} ${DRIVE_PHRASES[1]}`, item.cohort, 74);
  }
  for (const item of experienceCandidates) {
    add('experience', `India ${item.band} jobs hiring recruiter`, item.cohort, 68);
    add('email_job', `India ${item.band} job ${EMAIL_PHRASES[2]}`, item.cohort, 67);
  }
  for (const item of locationCandidates) {
    add('location', `India ${item.location} job openings hiring`, item.cohort, 82);
    add('walkin_drive', `India ${item.location} ${DRIVE_PHRASES[0]}`, item.cohort, 80);
  }
  for (const item of graduationCandidates) {
    add('graduation_year', `India jobs "${item.year} batch" OR "passed out ${item.year}"`, item.cohort, 50);
  }

  for (const source of Array.isArray(companySources) ? companySources.slice(0, 100) : []) {
    const company = textValue(source?.company_name);
    if (!company) continue;
    add('career_page', `"${company}" careers job openings India`, null, source?.is_new === true ? 88 : 70, { newBoard: source?.is_new === true });
  }

  const phraseQueries = EMAIL_PHRASES.slice(2).map((phrase) => ({ phrase, priority: 84 }));
  for (const { phrase, priority } of phraseQueries) {
    add('email_job', `India job hiring ${phrase}`, null, priority);
  }
  const values = [...queries.values()];
  const offset = Number.isSafeInteger(runNumber) && runNumber > 0 ? runNumber : 0;
  const buckets = new Map();
  for (const item of values) {
    const bucket = Math.floor(item.priority / 10);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(item);
  }
  const ordered = [...buckets.keys()].sort((a, b) => b - a).flatMap((bucket) => {
    const group = buckets.get(bucket).sort((a, b) => a.query.localeCompare(b.query));
    const start = group.length ? offset % group.length : 0;
    return start ? [...group.slice(start), ...group.slice(0, start)] : group;
  });
  return ordered.slice(0, maximum);
}

module.exports = {
  buildCandidateCohorts,
  buildSearchQueries,
  DEFAULT_ROLES,
  experienceBand,
  graduationYears,
  textValue,
};
