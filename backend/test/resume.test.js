'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { extractCandidateData } = require('../src/modules/resume/resume-extraction-service');
const { calculateExperience, validateAndNormalizeExtraction } = require('../src/modules/resume/resume-validator');

function field(value = null, evidence = null) {
  return {
    value,
    confidence: value === null ? null : 0.95,
    evidence,
    source: value === null ? null : 'explicit',
  };
}

function emptyExtraction() {
  return {
    personal_details: {
      full_name: field(),
      email: field(),
      phone: field(),
      location: field(),
      linkedin_url: field(),
      github_url: field(),
    },
    headline: field(),
    professional_summary: field(),
    current_job_title: field(),
    skills: [],
    work_experience: [],
    education: [],
    projects: [],
    certifications: [],
    suggested_roles: [],
  };
}

test('resume extraction preserves evidence-backed social URLs and leaves missing URLs null', () => {
  const extraction = emptyExtraction();
  extraction.personal_details.linkedin_url = field('https://www.linkedin.com/in/asha-rao', 'LinkedIn https://www.linkedin.com/in/asha-rao');
  extraction.personal_details.github_url = field('https://github.com/asharao', 'GitHub https://github.com/asharao');
  const parsedText = 'LinkedIn https://www.linkedin.com/in/asha-rao\nGitHub https://github.com/asharao';

  const normalized = validateAndNormalizeExtraction(extraction, parsedText);

  assert.equal(normalized.personal_details.linkedin_url.value, 'https://www.linkedin.com/in/asha-rao');
  assert.equal(normalized.personal_details.github_url.value, 'https://github.com/asharao');
  assert.equal(normalized.personal_details.email.value, null);
});

test('resume extraction drops unsupported social URLs instead of saving them', () => {
  const extraction = emptyExtraction();
  extraction.personal_details.linkedin_url = field('https://www.linkedin.com/in/invented', 'not present in the document');
  extraction.personal_details.github_url = field('javascript:alert(1)', 'javascript:alert(1)');

  const normalized = validateAndNormalizeExtraction(extraction, 'Candidate resume without profile links.');

  assert.equal(normalized.personal_details.linkedin_url.value, null);
  assert.equal(normalized.personal_details.github_url.value, null);
});

test('experience totals merge overlapping work months and keep unknown dates unknown', () => {
  const known = calculateExperience([
    { start_date: { value: '2023-01' }, end_date: { value: '2024-12' }, is_current: { value: false }, employment_type: { value: 'full_time' } },
    { start_date: { value: '2024-01' }, end_date: { value: '2025-12' }, is_current: { value: false }, employment_type: { value: 'full_time' } },
  ]);
  const incomplete = calculateExperience([
    { start_date: { value: '2023-01' }, end_date: { value: null }, is_current: { value: false }, employment_type: { value: 'full_time' } },
  ]);

  assert.deepEqual(known, { total: 36, fullTime: 36, internship: 0 });
  assert.deepEqual(incomplete, { total: null, fullTime: null, internship: null });
});

test('resume parsing captures common profile fields, education completion year, and explicit job preferences', () => {
  const parsedText = [
    'Asha Rao',
    'asha.rao@example.test | +91 98765 43210',
    'LinkedIn: https://www.linkedin.com/in/asha-rao',
    'Professional Summary',
    'Backend engineer building reliable Java services.',
    'Skills',
    'Java, Spring Boot, PostgreSQL',
    'Work Experience',
    'Software Engineer | Acme Corp | Jan 2021 - Present',
    '- Built backend services with Spring Boot.',
    'Backend Developer | Beta Labs | 2021/02 - 2023/11',
    '- Managed platform migrations.',
    'Education',
    'B.Tech in Computer Science',
    'Riverdale University | 2017 - 2021',
    'Preferred roles: Senior Software Engineer, Backend Engineer',
    'Preferred locations: Pune; Remote',
    'Open to locations: New York, NY',
  ].join('\n');

  const extraction = validateAndNormalizeExtraction(extractCandidateData(parsedText), parsedText);

  assert.equal(extraction.schema_version, 2);
  assert.equal(extraction.personal_details.full_name.value, 'Asha Rao');
  assert.equal(extraction.personal_details.phone.value, '+919876543210');
  assert.equal(extraction.work_experience[0].title.value, 'Software Engineer');
  assert.equal(extraction.work_experience[0].company.value, 'Acme Corp');
  assert.equal(extraction.work_experience[1].start_date.value, '2021-02');
  assert.equal(extraction.work_experience[1].end_date.value, '2023-11');
  assert.equal(extraction.education[0].institution.value, 'Riverdale University');
  assert.equal(extraction.education[0].passing_year.value, 2021);
  assert.deepEqual(extraction.preferred_roles.map((item) => item.value), ['Senior Software Engineer', 'Backend Engineer']);
  assert.deepEqual(extraction.preferred_locations.map((item) => item.value), ['Pune', 'Remote', 'New York, NY']);
});
