'use strict';

const SKILL_DICTIONARY = Object.freeze([
  'Java', 'Spring Boot', 'Spring', 'Microservices', 'REST API', 'REST APIs', 'SQL', 'MariaDB', 'MySQL',
  'PostgreSQL', 'Hibernate', 'JPA', 'JavaScript', 'TypeScript', 'React', 'Angular', 'Node.js', 'Express',
  'Python', 'C++', 'C#', '.NET', 'AWS', 'Azure', 'Docker', 'Kubernetes', 'Git', 'Maven', 'Gradle',
  'Jenkins', 'Kafka', 'Redis', 'Linux', 'HTML', 'CSS', 'Selenium', 'JUnit', 'Mockito',
]);

const EMAIL_MATCHERS = Object.freeze([
  /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi,
  /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+\s*(?:\[at\]|\(at\)|\s+at\s+)\s*[a-z0-9-]+(?:\s*(?:\[dot\]|\(dot\)|\s+dot\s+)\s*[a-z0-9-]+)+/gi,
]);

function stripMarkup(value) {
  return String(value || '')
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .trim();
}

function asMonths(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(unit.startsWith('year') || unit.startsWith('yr') ? number * 12 : number);
}

function experienceRequirement(text) {
  const content = String(text || '');
  const unit = '(years?|yrs?|months?|mos?)';
  const range = new RegExp(`\\b(\\d+(?:\\.\\d+)?)(?:\\s*${unit})?\\s*(?:-|\\u2013|\\u2014|to)\\s*(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, 'i').exec(content);
  if (range) {
    const lower = asMonths(range[1], (range[2] || range[4]).toLowerCase());
    const upper = asMonths(range[3], range[4].toLowerCase());
    if (lower !== null && upper !== null && upper >= lower && upper <= 1200) {
      const nearbyText = content.slice(Math.max(0, range.index - 48), Math.min(content.length, range.index + range[0].length + 48));
      return {
        min: lower,
        max: upper,
        minStrict: /(?:minimum|at least|must have|required)/i.test(nearbyText),
        maxStrict: /(?:maximum|up to|no more than|at most)/i.test(nearbyText),
      };
    }
  }

  const lowerBound = new RegExp(`\\b(?:minimum|at least|more than|minimum of)?\\s*(\\d+(?:\\.\\d+)?)\\s*${unit}\\s*\\+?\\s*(?:of\\s+)?experience\\b`, 'i').exec(content)
    || new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*${unit}\\s*\\+\\s*(?:of\\s+)?experience\\b`, 'i').exec(content);
  if (lowerBound) {
    const min = asMonths(lowerBound[1], lowerBound[2].toLowerCase());
    if (min !== null && min <= 1200) {
      return { min, max: null, minStrict: /(?:minimum|at least|must have|required)/i.test(lowerBound[0]), maxStrict: false };
    }
  }

  const upperBound = new RegExp(`\\b(?:maximum|up to|no more than|at most)\\s*(\\d+(?:\\.\\d+)?)\\s*${unit}\\s*(?:of\\s+)?experience\\b`, 'i').exec(content);
  if (upperBound) {
    const max = asMonths(upperBound[1], upperBound[2].toLowerCase());
    if (max !== null && max <= 1200) return { min: null, max, minStrict: false, maxStrict: true };
  }
  return { min: null, max: null, minStrict: false, maxStrict: false };
}

function passingYears(text) {
  const content = String(text || '');
  const years = new Set();
  const keyword = '(?:batch|passout|pass(?:ed|ing)?\\s*out|passing\\s*year|graduate(?:d|s|ion)?|graduation)';
  const yearRange = '(20\\d{2})(?:\\s*[-/\\u2013\\u2014]\\s*(20\\d{2}|\\d{2}))?';
  const patterns = [
    new RegExp(`\\b${keyword}\\b[^\\n.;]{0,50}\\b${yearRange}`, 'gi'),
    new RegExp(`\\b${yearRange}\\b[^\\n.;]{0,30}\\b${keyword}\\b`, 'gi'),
  ];
  for (const pattern of patterns) for (const match of content.matchAll(pattern)) {
    const startText = match[1].startsWith('20') ? match[1] : match[2];
    const endText = match[1].startsWith('20') ? match[2] : match[3];
    const start = Number(startText);
    if (start >= 2000 && start <= 2100) years.add(start);
    if (endText) {
      const end = Number(endText.length === 2 ? `${String(start).slice(0, 2)}${endText}` : endText);
      if (end >= start && end <= 2100) years.add(end);
    }
  }
  return [...years].sort((a, b) => a - b);
}

function passingYearsAreStrict(text, years) {
  if (!Array.isArray(years) || years.length === 0) return false;
  const content = String(text || '');
  const yearLabel = '(?:batch|passout|pass(?:ed|ing)?\\s*out|passing\\s*year|graduate(?:d|s|ion)?|graduation)';
  return years.some((year) => {
    const yearValue = String(year);
    return new RegExp(`\\b${yearValue}\\s*${yearLabel}\\b[^\\n.;]{0,30}\\bonly\\b`, 'i').test(content)
      || new RegExp(`\\bonly\\b[^\\n.;]{0,30}\\b${yearValue}\\s*${yearLabel}\\b`, 'i').test(content)
      || new RegExp(`\\b(?:must\\s+be|required|eligib(?:le|ility))\\b[^\\n.;]{0,40}\\b${yearValue}\\b`, 'i').test(content);
  });
}

function relevantSkills(text) {
  const content = String(text || '');
  const required = [];
  const preferred = [];
  for (const skill of SKILL_DICTIONARY) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(`(^|[^a-z0-9+#.])(${escaped})(?=$|[^a-z0-9+#.])`, 'i');
    const match = expression.exec(content);
    if (!match) continue;
    const prior = content.slice(Math.max(0, match.index - 100), match.index).toLowerCase();
    if (/(?:preferred|nice to have|bonus|desirable|optional)[^\n]{0,80}$/.test(prior)) preferred.push(skill);
    else if (/(?:required|requirements|qualifications|must have|minimum skills|what you bring)[^\n]{0,100}$/.test(prior)) required.push(skill);
  }
  return { required: [...new Set(required)], preferred: [...new Set(preferred)] };
}

function normalizeEmailCandidate(value) {
  return value
    .replace(/\s*(?:\[at\]|\(at\)|\s+at\s+)\s*/i, '@')
    .replace(/\s*(?:\[dot\]|\(dot\)|\s+dot\s+)\s*/gi, '.')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function emailEvidenceContext(content, index, length) {
  const before = content.slice(0, index);
  const after = content.slice(index + length);
  const lineStart = before.lastIndexOf('\n') + 1;
  const nextLine = after.indexOf('\n');
  let start = lineStart;
  let end = nextLine < 0 ? content.length : index + length + nextLine;
  const currentLine = content.slice(start, end);
  if (!/(?:send|share|email|mail|forward|submit|apply|reach\s+out|resume|cv|profile|application)/i.test(currentLine)) {
    const previousNewline = before.lastIndexOf('\n', Math.max(0, lineStart - 2));
    const previousLine = content.slice(previousNewline + 1, Math.max(previousNewline + 1, lineStart - 1));
    if (previousLine.trim() && !/^\s*$/.test(previousLine)) start = previousNewline + 1;
    if (nextLine >= 0) {
      const afterNext = content.indexOf('\n', index + length + nextLine + 1);
      const followingLine = content.slice(index + length + nextLine + 1, afterNext < 0 ? content.length : afterNext);
      if (followingLine.trim() && !/^\s*$/.test(followingLine)) end = afterNext < 0 ? content.length : afterNext;
    }
  }
  const context = content.slice(start, end).trim();
  const email = content.slice(index, index + length).toLowerCase();
  const sentences = context.split(/(?<=[!?])\s+|\.\s+(?=[A-Z])/);
  const containingSentence = sentences.find((sentence) => sentence.toLowerCase().includes(email));
  const evidence = containingSentence || context;
  return evidence.length <= 500 ? evidence : evidence.slice(0, 500);
}

function findEmailApplication(text) {
  const content = String(text || '');
  const intent = /(?:send|share|email|mail|forward|submit|apply|reach\s+out)[\s\S]{0,80}(?:resume|cv|profile|application)|(?:resume|cv|profile|application)[\s\S]{0,80}(?:send|share|email|mail|forward|submit|apply|reach\s+out)/i;
  for (const matcher of EMAIL_MATCHERS) {
    matcher.lastIndex = 0;
    for (const match of content.matchAll(matcher)) {
      const email = normalizeEmailCandidate(match[0]);
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) continue;
      const evidence = emailEvidenceContext(content, match.index, match[0].length);
      if (intent.test(evidence)) return { email, evidence };
    }
  }
  return null;
}

function riskFlags(text) {
  const content = String(text || '');
  const flags = [];
  if (/\b(?:pay|payment|fee|registration charge|processing charge|training fee)\b[^\n.]{0,100}\b(?:job|interview|offer|selection|training|registration)\b/i.test(content)
      || /\b(?:job|interview|offer|selection|registration)\b[^\n.]{0,100}\b(?:fee|charge|payment)\b/i.test(content)) {
    flags.push('RECRUITMENT_FEE_MENTIONED');
  }
  if (/\bwhatsapp\b/i.test(content) && !/(?:email|apply|application|career portal)/i.test(content)) {
    flags.push('WHATSAPP_ONLY_CONTACT_POSSIBLE');
  }
  return flags;
}

function extractJobFacts(rawDescription) {
  const description = stripMarkup(rawDescription);
  const experience = experienceRequirement(description);
  const years = passingYears(description);
  const emailApplication = findEmailApplication(description);
  const skills = relevantSkills(description);
  return {
    description,
    experienceMinMonths: experience.min,
    experienceMaxMonths: experience.max,
    experienceMinIsStrict: experience.minStrict,
    experienceMaxIsStrict: experience.maxStrict,
    passingYears: years,
    graduationYearsAreStrict: passingYearsAreStrict(description, years),
    requiredSkills: skills.required,
    preferredSkills: skills.preferred,
    emailApplication,
    riskFlags: riskFlags(description),
  };
}

module.exports = {
  experienceRequirement,
  extractJobFacts,
  findEmailApplication,
  passingYears,
  passingYearsAreStrict,
  relevantSkills,
  riskFlags,
  stripMarkup,
};
