'use strict';

const { resumeExtractionSchema } = require('./resume-schema');
const { ResumeProcessingError } = require('./resume-processing-error');
const SKILLS = require('./data/technical-skills.json');
const SKILL_CANDIDATES = SKILLS.flatMap(({ category, name, aliases }) => aliases.map((alias) => ({ category, name, alias })))
  .sort((left, right) => right.alias.length - left.alias.length);

const SECTION_PATTERNS = [
  ['summary', /^(?:(?:professional\s+)?summary|profile|about\s+me)$/i],
  ['skills', /^(?:(?:technical\s+)?skills|technical\s+expertise|technologies|tech\s+stack|core\s+competencies)$/i],
  ['experience', /^(?:(?:work|professional|employment)\s+experience|experience|employment\s+history|internships?)$/i],
  ['education', /^(?:education|academic\s+background|qualifications)$/i],
  ['projects', /^(?:(?:personal\s+)?projects|selected\s+projects)$/i],
  ['certifications', /^(?:certifications?|licenses?|courses\s+and\s+certifications)$/i],
  ['achievements', /^(?:achievements?|awards|honors)$/i],
  ['preferences', /^(?:job\s+preferences|career\s+preferences|target\s+roles?|desired\s+roles?|preferred\s+(?:roles?|locations?))$/i],
];

const MONTHS = new Map([
  ['jan', 1], ['january', 1], ['feb', 2], ['february', 2], ['mar', 3], ['march', 3],
  ['apr', 4], ['april', 4], ['may', 5], ['jun', 6], ['june', 6], ['jul', 7], ['july', 7],
  ['aug', 8], ['august', 8], ['sep', 9], ['sept', 9], ['september', 9], ['oct', 10],
  ['october', 10], ['nov', 11], ['november', 11], ['dec', 12], ['december', 12],
]);
const MONTH_NAME = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DATE_TOKEN = `(?:${MONTH_NAME}\\.?\\s+\\d{4}|(?:0?[1-9]|1[0-2])[/-]\\d{4}|(?:19|20)\\d{2}[/-](?:0?[1-9]|1[0-2])|(?:19|20)\\d{2})`;
const DATE_RANGE = new RegExp(`(${DATE_TOKEN})\\s*(?:-|\\u2010|\\u2011|\\u2012|\\u2013|\\u2014|\\u2015|\\u2212|\\bto\\b|\\buntil\\b)\\s*(present|current|now|${DATE_TOKEN})`, 'i');
const ROLE_WORDS = /\b(developer|engineer|manager|analyst|consultant|intern|designer|architect|administrator|lead|specialist|scientist|director|executive|associate|technician|tester|qa|product owner|scrum master|data engineer|devops)\b/i;
const COMPANY_WORDS = /\b(incorporated|inc\.?|llc|ltd\.?|limited|corp\.?|corporation|pvt\.?|private|technologies|solutions|systems|labs|studio|university|college|bank|group|consulting|services)\b/i;
const DEGREE_WORDS = /\b(b\.?\s?tech|b\.?\s?e\.?|b\.?\s?sc|b\.?\s?s\.?|bca|bba|bcom|b\.?\s?com|m\.?\s?tech|m\.?\s?e\.?|m\.?\s?sc|m\.?\s?s\.?|mca|mba|ph\.?\s?d\.?|bachelor(?:'s)?|master(?:'s)?|diploma|associate(?:'s)?|high school|10th|12th|hsc|ssc)\b/i;

function blankField() {
  return { value: null, confidence: null, evidence: null, source: null };
}

function field(value, evidence, confidence = 0.7) {
  const normalized = String(value || '').trim();
  const quote = String(evidence || '').trim();
  if (!normalized || !quote) return blankField();
  return { value: normalized, confidence, evidence: quote, source: 'explicit' };
}

function yearField(value, evidence, confidence = 0.7) {
  const year = Number(value);
  const quote = String(evidence || '').trim();
  if (!Number.isInteger(year) || year < 1900 || year > 2100 || !quote) {
    return { value: null, confidence: null, evidence: null, source: null };
  }
  return { value: year, confidence, evidence: quote, source: 'explicit' };
}

function sectionName(line) {
  const value = line.trim().replace(/^[-•▪◦*\s]+/, '').replace(/[:|\s]+$/g, '').trim();
  if (!value || value.length > 55) return null;
  return SECTION_PATTERNS.find(([, pattern]) => pattern.test(value))?.[0] || null;
}

function splitSections(text) {
  const sections = new Map([['header', []]]);
  let current = 'header';
  for (const line of text.split('\n')) {
    const inlineHeader = /^\s*([^:]{2,55})\s*:\s*(.*?)\s*$/.exec(line);
    const detected = sectionName(line) || (inlineHeader ? sectionName(inlineHeader[1]) : null);
    if (detected) {
      current = detected;
      if (!sections.has(current)) sections.set(current, []);
      if (inlineHeader?.[2]) sections.get(current).push(inlineHeader[2]);
      continue;
    }
    sections.get(current).push(line);
  }
  return sections;
}

function linesOf(sections, name) {
  return (sections.get(name) || []).map((line) => line.trim()).filter(Boolean);
}

function labeledValue(lines, labels) {
  const pattern = new RegExp(`^\\s*(?:${labels})\\s*[:|–-]\\s*(.+?)\\s*$`, 'i');
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) return { value: match[1].trim(), evidence: line };
  }
  return null;
}

function firstUrl(lines, hostPattern, excludedHostPattern = null) {
  for (const line of lines) {
    const matches = line.matchAll(/(?:https?:\/\/|www\.)[^\s<>"']+|(?<![\w@])(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"']*)?/gi);
    for (const match of matches) {
      const candidate = match[0].replace(/[),.;|]+$/g, '');
      const value = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate.replace(/^www\./i, '')}`;
      if (hostPattern.test(value) && !excludedHostPattern?.test(value)) return { value, evidence: line };
    }
  }
  return null;
}

function extractLocation(lines) {
  const labeled = labeledValue(lines, 'location|based in|address|city|residing in');
  if (labeled) {
    const value = labeled.value.split(/\s*[|\u2022]\s*/)[0].trim();
    return value ? { ...labeled, value } : null;
  }
  for (const line of lines) {
    const candidate = line.split(/\s*[|\u2022]\s*/)[0].trim();
    if (candidate.length < 4 || candidate.length > 90 || /@|https?:|www\.|\d{5,}|\b(?:linkedin|github|phone|mobile|email)\b/i.test(candidate)) continue;
    if (ROLE_WORDS.test(candidate) || DEGREE_WORDS.test(candidate)) continue;
    const parts = candidate.split(',').map((part) => part.trim());
    if (parts.length >= 2 && parts.length <= 3 && parts.every((part) => /^[\p{L}\p{M} .'()-]{2,45}$/u.test(part))) {
      return { value: candidate, evidence: line };
    }
  }
  return null;
}

function extractEmail(text) {
  const match = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/i.exec(text);
  if (!match) return blankField();
  const evidence = text.split('\n').find((line) => line.includes(match[0])) || match[0];
  return field(match[0].toLowerCase(), evidence, 0.98);
}

function extractPhone(lines) {
  const ordered = [...lines].sort((left, right) => Number(/phone|mobile|contact|tel/i.test(right)) - Number(/phone|mobile|contact|tel/i.test(left)));
  for (const line of ordered) {
    const candidates = line.match(/\+?\d[\d ().-]{5,}\d/g) || [];
    for (const candidate of candidates) {
      const digits = candidate.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) continue;
      if (/\b(?:19|20)\d{2}\s*[-–—/]\s*(?:19|20)\d{2}\b/.test(candidate)) continue;
      const value = `${candidate.trim().startsWith('+') ? '+' : ''}${digits}`;
      return field(value, line, /phone|mobile|contact|tel/i.test(line) ? 0.96 : 0.75);
    }
  }
  return blankField();
}

function extractName(headerLines) {
  const excluded = /\b(resume|curriculum vitae|profile|summary|developer|engineer|manager|analyst|consultant|designer|architect|objective|email|phone|mobile|linkedin|github)\b/i;
  for (const line of headerLines.slice(0, 12)) {
    const candidate = line.split(/[|•]/)[0].replace(/\s+-\s+.*$/, '').trim();
    if (candidate.length < 2 || candidate.length > 70 || excluded.test(candidate)) continue;
    if (/@|https?:|\d{3}|[<>]/i.test(candidate)) continue;
    const words = candidate.split(/\s+/);
    if (words.length >= 2 && words.length <= 5 && words.every((word) => /^[\p{L}][\p{L}'’.\-]*$/u.test(word))) {
      return field(candidate, line, 0.68);
    }
  }
  return blankField();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSkills(lines, confidence, allowUnlistedSkills = false) {
  const found = new Map();
  for (const evidence of lines) {
    const occupied = [];
    for (const candidate of SKILL_CANDIDATES) {
      const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escapeRegExp(candidate.alias)})(?=$|[^\\p{L}\\p{N}])`, 'giu');
      let match;
      while ((match = pattern.exec(evidence)) !== null) {
        if (confidence < 0.8 && candidate.alias.length <= 2) {
          const explicitShortName = candidate.name === 'Go'
            ? /\b(?:golang|go\s+programming|programming\s+language)\b/i.test(evidence)
            : candidate.name === 'C' && /\b(?:c\s+programming|programming\s+language)\b/i.test(evidence);
          if (!explicitShortName) continue;
        }
        const start = match.index + match[0].indexOf(match[1]);
        const end = start + match[1].length;
        if (occupied.some(([priorStart, priorEnd]) => start < priorEnd && end > priorStart)) continue;
        occupied.push([start, end]);
        const key = candidate.name.toLocaleLowerCase('en').normalize('NFKC').replace(/[^\p{L}\p{N}+#]/gu, '');
        if (!found.has(key)) {
          found.set(key, {
            name: candidate.name,
            category: candidate.category,
            confidence,
            evidence,
            source: 'explicit',
          });
        }
      }
    }
    if (allowUnlistedSkills) {
      const tokens = evidence.replace(/^\s*(?:skills?|technologies|tools?|languages?|frameworks?|platforms?|databases?|programming(?:\s+languages?)?|soft\s+skills?)\s*[:=-]\s*/i, '')
        .split(/[,;|\u2022\u00b7]+/)
        .map((item) => item.replace(/^\s*[-*]+\s*/, '').trim())
        .filter(Boolean);
      for (const token of tokens) {
        const key = token.toLocaleLowerCase('en').normalize('NFKC').replace(/[^\p{L}\p{N}+#]/gu, '');
        const heading = /^(?:skills?|technologies|tools?|programming languages?|frameworks?|databases?|soft skills?|other)$/i.test(token);
        const plausible = token.length <= 100 && token.split(/\s+/).length <= 6
          && /^[\p{L}\p{N}][\p{L}\p{N}+#./ &'()-]*$/u.test(token)
          && !/[.!?]$/.test(token) && !heading;
        if (!plausible || !key || found.has(key)) continue;
        found.set(key, { name: token, category: 'other', confidence, evidence, source: 'explicit' });
      }
    }
  }
  return [...found.values()];
}

function parseDateToken(token, edge = 'start') {
  const value = token.trim().replace(/\./g, '');
  const monthName = new RegExp(`^(${MONTH_NAME})\\s+(\\d{4})$`, 'i').exec(value);
  if (monthName) {
    const month = MONTHS.get(monthName[1].toLowerCase());
    return month ? `${monthName[2]}-${String(month).padStart(2, '0')}` : null;
  }
  const yearFirst = /^((?:19|20)\d{2})[/-](0?[1-9]|1[0-2])$/.exec(value);
  if (yearFirst) return `${yearFirst[1]}-${String(Number(yearFirst[2])).padStart(2, '0')}`;
  const numeric = /^(0?[1-9]|1[0-2])[/-](\d{4})$/.exec(value);
  if (numeric) return `${numeric[2]}-${String(Number(numeric[1])).padStart(2, '0')}`;
  const yearOnly = /^(?:19|20)\d{2}$/.exec(value);
  if (yearOnly) return `${value}-${edge === 'end' ? '12' : '01'}`;
  return null;
}

function parseExperience(lines) {
  const ranges = [];
  lines.forEach((line, index) => {
    const match = DATE_RANGE.exec(line);
    if (match) ranges.push({ index, line, start: parseDateToken(match[1], 'start'), end: /^(present|current|now)$/i.test(match[2]) ? null : parseDateToken(match[2], 'end'), isCurrent: /^(present|current|now)$/i.test(match[2]), hasDate: true });
  });
  lines.forEach((line, index) => {
    const labeledRole = /^\s*(?:title|job title|position|designation|role)\s*[:=-]\s*.+/i.test(line);
    const likelyRole = (ROLE_WORDS.test(line) || labeledRole) && line.length <= 140
      && !/^\s*[-*]\s+/.test(line)
      && !/\b(?:developed|built|designed|implemented|managed|led|created|maintained|delivered|automated|improved|supported)\b/i.test(line);
    const hasNearbyDate = ranges.some((range) => Math.abs(range.index - index) <= 3);
    if (likelyRole && !hasNearbyDate) {
      ranges.push({ index, line, start: null, end: null, isCurrent: false, hasDate: false });
    }
  });
  ranges.sort((left, right) => left.index - right.index);

  const experiences = [];
  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    const priorRangeIndex = ranges[index - 1]?.index ?? -1;
    const nextRangeIndex = ranges[index + 1]?.index ?? lines.length;
    const startIndex = range.hasDate ? Math.max(priorRangeIndex + 1, range.index - 3) : Math.max(priorRangeIndex + 1, range.index - 2);
    const endIndex = range.hasDate ? Math.min(nextRangeIndex, range.index + 80) : nextRangeIndex;
    const context = lines.slice(startIndex, endIndex).filter(Boolean);
    const withoutDate = range.hasDate ? range.line.replace(DATE_RANGE, '').trim() : range.line;
    const titleLabel = labeledValue(context, 'title|job title|position|designation|role');
    const companyLabel = labeledValue(context, 'company|employer|organization|organisation');
    let title = titleLabel;
    let company = companyLabel;

    for (const line of context) {
      const segments = line.split(/\s*[|•]\s*|\s+at\s+/i).map((part) => part.trim()).filter(Boolean);
      const roleSegment = segments.find((part) => ROLE_WORDS.test(part));
      if (!title && roleSegment) title = { value: roleSegment.replace(/^(?:title|position|role)\s*[:|-]\s*/i, ''), evidence: line };
      if (!company && segments.length > 1) {
        const companySegment = segments.find((part) => part !== roleSegment
          && !DATE_RANGE.test(part)
          && !ROLE_WORDS.test(part)
          && !/^(?:title|position|role|company|employer|organization|organisation)\s*[:|-]/i.test(part)
          && !/^https?:\/\//i.test(part)
          && !/^[\d\s.,()+-]+$/.test(part));
        if (companySegment) {
          const labeledCompany = labeledValue([companySegment], 'company|employer|organization|organisation');
          company = labeledCompany || { value: companySegment, evidence: line };
        }
      }
      if (!company && COMPANY_WORDS.test(line) && !ROLE_WORDS.test(line)) company = { value: line.replace(/^[•*-]\s*/, ''), evidence: line };
    }
    if (!title && ROLE_WORDS.test(withoutDate)) title = { value: withoutDate.replace(/^[•*-]\s*/, ''), evidence: range.line };
    if (!company && COMPANY_WORDS.test(withoutDate) && !ROLE_WORDS.test(withoutDate)) company = { value: withoutDate, evidence: range.line };

    if (!company) {
      const companyLine = context.map((line, contextIndex) => ({ line, contextIndex }))
        .filter(({ line }) => line !== range.line
          && line.length <= 140
          && !DATE_RANGE.test(line)
          && !ROLE_WORDS.test(line)
          && !/^(?:company|employer|organization|organisation|title|position|role)\s*[:|-]/i.test(line)
          && !/^(?:[-*])\s+/.test(line)
          && !/\b(?:developed|built|designed|implemented|managed|led|created|maintained|delivered|automated|improved|supported)\b/i.test(line)
          && !/@|https?:\/\//i.test(line))
        .sort((left, right) => Math.abs(left.contextIndex - range.index + startIndex) - Math.abs(right.contextIndex - range.index + startIndex))[0];
      if (companyLine) company = { value: companyLine.line.trim(), evidence: companyLine.line };
    }

    const employmentLine = context.find((line) => /\b(intern(?:ship)?|full[ -]?time|part[ -]?time|contract(?:or)?|freelance)\b/i.test(line));
    const employmentType = employmentLine ? (/\bintern/i.test(employmentLine) ? 'internship' : /\bpart[ -]?time\b/i.test(employmentLine) ? 'part_time' : /\bcontract|freelance\b/i.test(employmentLine) ? 'contract' : 'full_time') : null;
    const bullets = context.filter((line) => /^[•▪◦*-]\s+/.test(line) || /\b(developed|built|designed|implemented|managed|led|created|maintained|delivered|automated|improved|supported)\b/i.test(line));
    const technologies = extractSkills(context, 0.72);
    const experience = {
      company: company ? field(company.value, company.evidence, 0.66) : blankField(),
      title: title ? field(title.value, title.evidence, 0.72) : blankField(),
      employment_type: employmentType ? field(employmentType, employmentLine, 0.7) : blankField(),
      start_date: range.start ? field(range.start, range.line, 0.78) : blankField(),
      end_date: range.end ? field(range.end, range.line, 0.78) : blankField(),
      is_current: range.isCurrent
        ? { value: true, confidence: 0.95, evidence: range.line, source: 'explicit' }
        : range.hasDate ? { value: false, confidence: 0.74, evidence: range.line, source: 'explicit' } : blankField(),
      responsibilities: [...new Set(bullets)].slice(0, 30).map((line) => ({ value: line.replace(/^[•▪◦*-]\s*/, '').trim(), confidence: 0.67, evidence: line, source: 'explicit' })),
      technologies,
    };
    if (!experiences.some((item) => item.company.value === experience.company.value && item.title.value === experience.title.value && item.start_date.value === experience.start_date.value && item.end_date.value === experience.end_date.value)) {
      experiences.push(experience);
    }
  }
  return experiences;
}

function extractEducation(lines) {
  const entries = [];
  const degreeIndices = [];
  lines.forEach((line, index) => { if (DEGREE_WORDS.test(line)) degreeIndices.push(index); });
  if (degreeIndices.length === 0) {
    const institutionLine = lines.find((line) => /\b(?:university|college|school|institute|academy)\b/i.test(line));
    const yearLine = lines.find((line) => /\b(?:19|20)\d{2}\b/.test(line));
    const years = yearLine?.match(/\b((?:19|20)\d{2})\b/g) || [];
    if (institutionLine || years.length) {
      entries.push({
        institution: institutionLine ? field(institutionLine.replace(/\s*[-|,]?\s*(?:19|20)\d{2}(?:\s*[-–—]\s*(?:19|20)\d{2})?\s*$/, '').trim(), institutionLine, 0.65) : blankField(),
        degree: blankField(),
        specialization: blankField(),
        passing_year: years.length ? yearField(years[years.length - 1], yearLine, 0.68) : blankField(),
        grade: blankField(),
      });
    }
    return entries;
  }
  for (let position = 0; position < degreeIndices.length; position += 1) {
    const index = degreeIndices[position];
    const start = Math.max(position ? degreeIndices[position - 1] + 1 : 0, index - 1);
    const end = Math.min(degreeIndices[position + 1] ?? lines.length, index + 3);
    const context = lines.slice(start, end);
    const degreeLine = lines[index];
    const institution = labeledValue(context, 'institution|university|college|school');
    const yearLine = context.find((line) => /\b(?:19|20)\d{2}\b/.test(line));
    const yearMatches = yearLine?.match(/\b((?:19|20)\d{2})\b/g) || [];
    const passingYear = yearMatches.length ? yearMatches[yearMatches.length - 1] : null;
    const gradeLine = context.find((line) => /\b(?:cgpa|gpa|percentage|percent|grade|score)\b/i.test(line));
    const specializationMatch = /\b(?:in|major(?:ed)?\s+in|speciali[sz]ation\s*[:=-]?)\s+([^,;|()]+?)(?=\s+(?:with|cgpa|gpa|grade|score)\b|[,;|()]|$)/i.exec(degreeLine);
    const candidates = context.filter((line) => line !== degreeLine && line !== yearLine && line !== gradeLine && !DEGREE_WORDS.test(line));
    const institutionFromYearLine = yearLine && yearLine !== degreeLine
      ? yearLine.replace(/\b(?:19|20)\d{2}\b/g, '').replace(/[|,;–—-]+/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
    entries.push({
      institution: institution ? field(institution.value, institution.evidence, 0.7)
        : institutionFromYearLine ? field(institutionFromYearLine, yearLine, 0.65)
          : candidates[0] ? field(candidates[0], candidates[0], 0.61) : blankField(),
      degree: field(degreeLine.replace(/\s*[-|,]?\s*(?:19|20)\d{2}\s*$/, '').trim(), degreeLine, 0.77),
      specialization: specializationMatch ? field(specializationMatch[1].trim(), degreeLine, 0.68) : blankField(),
      passing_year: passingYear ? yearField(passingYear, yearLine, 0.77) : { value: null, confidence: null, evidence: null, source: null },
      grade: gradeLine ? field(gradeLine.replace(/^.*?\b(?:cgpa|gpa|percentage|percent|grade|score)\b\s*[:=-]?\s*/i, ''), gradeLine, 0.74) : blankField(),
    });
  }
  return entries;
}

function splitBlocks(lines) {
  const blocks = [];
  let current = [];
  for (const line of lines) {
    if (!line.trim()) {
      if (current.length) blocks.push(current);
      current = [];
    } else current.push(line.trim());
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function rawLinesOf(sections, name) {
  return (sections.get(name) || []).map((line) => line.trim());
}

function splitProjectBlocks(lines) {
  const blocks = [];
  let current = [];
  const actionWords = /\b(?:built|created|developed|designed|implemented|launched|managed|maintained|deployed|automated|improved|integrated)\b/i;
  for (const line of lines) {
    if (!line) {
      if (current.length) blocks.push(current);
      current = [];
      continue;
    }
    const explicitHeading = /^project(?:\s+\d+)?\s*[:|-]\s*.+$/i.test(line);
    const titleHeading = line.length <= 100
      && /^[\p{Lu}\p{N}][\p{L}\p{N} .&'()/-]*$/u.test(line)
      && line.split(/\s+/).length <= 9
      && !/^(?:a|an|the)\s/i.test(line)
      && !actionWords.test(line);
    if (current.length && (explicitHeading || titleHeading)) {
      blocks.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function extractProjects(lines) {
  return splitProjectBlocks(lines).map((block) => {
    const first = block[0];
    const named = first.match(/^project(?:\s+\d+)?\s*[:|-]\s*(.+)$/i);
    const nameValue = named?.[1] || (!/^https?:\/\//i.test(first) && first.length <= 140 ? first.replace(/^[•▪◦*-]\s*/, '') : '');
    const extractedName = nameValue?.replace(/(?:https?:\/\/|www\.)\S+/gi, '').replace(/\s*[|,;:\-\u2010-\u2015]+\s*$/, '').trim();
    const name = extractedName && !/^(?:github|gitlab|demo|website|project url|url)\s*[:=-]/i.test(extractedName)
      ? field(extractedName, first, 0.63) : blankField();
    const links = firstUrl(block, /github\.com|gitlab\.com|https?:\/\//i);
    const knownTechnologies = extractSkills(block, 0.68);
    const labeledTechnologyLines = block.filter((line) => /^\s*(?:technologies|technology|tech stack|tools|stack)\s*[:=-]/i.test(line));
    const listedTechnologies = extractSkills(labeledTechnologyLines, 0.86, true);
    const technologies = [...new Map([...knownTechnologies, ...listedTechnologies]
      .map((skill) => [skill.name.toLocaleLowerCase('en').normalize('NFKC').replace(/[^\p{L}\p{N}+#]/gu, ''), skill])).values()];
    const descriptionLines = block.filter((line) => line !== first
      && !/^(?:https?:\/\/|www\.)/i.test(line)
      && !/^\s*(?:technologies|technology|tech stack|tools|stack)\s*[:=-]/i.test(line)
      && !/^\s*(?:github|gitlab|demo|website|project url|url)\s*[:=-]/i.test(line));
    const description = descriptionLines.length ? field(descriptionLines.join('\n'), descriptionLines.join('\n'), 0.6) : blankField();
    return {
      name,
      description,
      project_url: links ? field(links.value, links.evidence, 0.9) : blankField(),
      technologies,
    };
  }).filter((item) => item.name.value || item.description.value || item.project_url.value || item.technologies.length);
}

function parseDocumentDate(line) {
  const match = new RegExp(`\\b${DATE_TOKEN}\\b`, 'i').exec(line);
  if (!match) return null;
  const value = parseDateToken(match[0]);
  return value ? { value, evidence: line } : null;
}

function extractCertifications(lines) {
  const nonEmpty = lines.filter(Boolean);
  const blockLists = nonEmpty.length > 1 && nonEmpty.every((line) => /\b(certified|certification|certificate|license|licence)\b/i.test(line))
    ? nonEmpty.map((line) => [line])
    : splitBlocks(lines);
  return blockLists.map((block) => {
    const nameLine = block.find((line) => !/^issuer\s*:/i.test(line)) || '';
    const nameLabel = labeledValue(block, 'certification|certificate|license|licence|name');
    const issuer = labeledValue(block, 'issuer|issued by|provider|organization|organisation');
    const byMatch = nameLine.match(/\s+(?:issued\s+by|by)\s+(.+)$/i);
    const dateLines = block.map(parseDocumentDate).filter(Boolean);
    return {
      name: nameLabel ? field(nameLabel.value, nameLabel.evidence, 0.73) : field(nameLine, nameLine, 0.61),
      issuer: issuer ? field(issuer.value, issuer.evidence, 0.72) : (byMatch ? field(byMatch[1], nameLine, 0.66) : blankField()),
      issue_date: dateLines[0] ? field(dateLines[0].value, dateLines[0].evidence, 0.72) : blankField(),
      expiration_date: dateLines[1] ? field(dateLines[1].value, dateLines[1].evidence, 0.68) : blankField(),
    };
  }).filter((item) => item.name.value || item.issuer.value || item.issue_date.value || item.expiration_date.value);
}

function splitPreferenceValues(value, allowCommaList) {
  const groups = value.split(/[;|]/).map((item) => item.trim()).filter(Boolean);
  if (!allowCommaList) return groups;
  return groups.flatMap((group) => group.split(',').map((item) => item.trim()).filter(Boolean));
}

function extractPreferenceItems(text, labels, allowCommaList = true) {
  const pattern = new RegExp(`^\\s*(?:${labels})\\s*[:|–-]\\s*(.+?)\\s*$`, 'i');
  const seen = new Set();
  const items = [];
  for (const line of text.split('\n')) {
    const match = pattern.exec(line);
    if (!match) continue;
    for (const value of splitPreferenceValues(match[1], allowCommaList)) {
      const key = value.toLocaleLowerCase('en');
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ value, confidence: 0.86, evidence: line.trim(), source: 'explicit' });
    }
  }
  return items;
}

function extractCandidateData(parsedText) {
  const text = String(parsedText || '').replace(/\r\n?/g, '\n').trim();
  if (text.length < 20) throw new ResumeProcessingError('DOCUMENT_TEXT_EMPTY', 'No readable resume text was found. Try a clearer or text-based copy.');

  const sections = splitSections(text);
  const header = linesOf(sections, 'header');
  const experience = parseExperience(linesOf(sections, 'experience'));
  const allLines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const skillLines = sections.has('skills') ? linesOf(sections, 'skills') : allLines;
  const skillConfidence = sections.has('skills') ? 0.9 : 0.56;
  const email = extractEmail(text);
  const linkedin = firstUrl(header, /linkedin\.com\/in\//i);
  const github = firstUrl(header, /github\.com\//i);
  const portfolio = firstUrl(header, /https?:\/\//i, /(?:linkedin|github)\.com/i);
  const location = extractLocation(header);
  const explicitHeadline = labeledValue(header, 'headline|professional title|current title');
  const explicitSummary = labeledValue(header, 'professional summary|summary|profile');
  const summaryLines = linesOf(sections, 'summary');
  const title = labeledValue(header, 'current job title|job title|designation|role');
  const currentExperience = experience.find((item) => item.is_current.value && item.title.value);
  const education = extractEducation(linesOf(sections, 'education'));

  const raw = {
    personal_details: {
      full_name: extractName(header),
      email,
      phone: extractPhone(header),
      location: location ? field(location.value, location.evidence, 0.74) : blankField(),
      linkedin_url: linkedin ? field(linkedin.value, linkedin.evidence, 0.92) : blankField(),
      github_url: github ? field(github.value, github.evidence, 0.92) : blankField(),
      portfolio_url: portfolio ? field(portfolio.value, portfolio.evidence, 0.88) : blankField(),
    },
    headline: explicitHeadline ? field(explicitHeadline.value, explicitHeadline.evidence, 0.75) : blankField(),
    professional_summary: explicitSummary
      ? field(explicitSummary.value, explicitSummary.evidence, 0.75)
      : summaryLines.length ? field(summaryLines.join('\n'), summaryLines.join('\n'), 0.7) : blankField(),
    current_job_title: title ? field(title.value, title.evidence, 0.76) : currentExperience ? currentExperience.title : blankField(),
    skills: extractSkills(skillLines, skillConfidence, sections.has('skills')),
    work_experience: experience,
    education,
    projects: extractProjects(rawLinesOf(sections, 'projects')),
    certifications: extractCertifications(rawLinesOf(sections, 'certifications')),
    preferred_roles: extractPreferenceItems(text, 'preferred\\s+(?:job\\s+)?roles?|target\\s+roles?|desired\\s+roles?|looking\\s+for|seeking'),
    preferred_locations: extractPreferenceItems(text, 'preferred\\s+locations?|target\\s+locations?|desired\\s+locations?|open\\s+to\\s+locations?|willing\\s+to\\s+relocate\\s+to', false),
    suggested_roles: [],
  };
  try {
    return resumeExtractionSchema.parse(raw);
  } catch (error) {
    throw new ResumeProcessingError('RULE_EXTRACTION_INVALID', 'The local resume parser returned unsupported data.');
  }
}

module.exports = { extractCandidateData };
