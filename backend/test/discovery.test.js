'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { resolveBraveSearchApiKey } = require('../src/config/brave-api-key');
const { resolveTavilySearchApiKey } = require('../src/config/tavily-api-key');
const { buildSearchQueries } = require('../src/modules/discovery/search-query-generator');
const { calculateMatch } = require('../src/modules/discovery/matching-service');
const { validateExtraction } = require('../src/modules/discovery/opportunity-validator');
const { isAllowedSourceHost, isBlockedHost, normalizeSourceUrl } = require('../src/modules/discovery/content-extractor');

function fact(value = null, evidence = null) {
  return { value, evidence };
}

function extraction(overrides = {}) {
  return {
    opportunityType: 'email_job',
    isHiring: fact(true, 'Hiring'),
    isCancelled: fact(false),
    title: fact('Software Developer', 'Software Developer'),
    companyName: fact('Acme Systems', 'Acme Systems'),
    city: fact(),
    state: fact(),
    country: fact(),
    requiredSkills: [],
    preferredSkills: [],
    responsibilities: [],
    education: [],
    passingYears: [],
    graduationYearsAreStrict: fact(false),
    experienceMinMonths: fact(),
    experienceMaxMonths: fact(),
    experienceMinIsStrict: fact(false),
    experienceMaxIsStrict: fact(false),
    employmentType: fact(),
    workMode: fact(),
    salaryText: fact(),
    applicationMethod: 'email',
    hrEmail: fact('hr@acme.example', 'Send your resume to hr@acme.example'),
    applicationUrl: fact(),
    deadline: fact(),
    postedAt: fact(),
    joiningPreference: fact(),
    driveDate: fact(),
    reportingStartTime: fact(),
    reportingEndTime: fact(),
    venueAddress: fact(),
    documentsRequired: [],
    interviewRounds: [],
    registrationUrl: fact(),
    registrationDeadline: fact(),
    contactEmail: fact(),
    ...overrides,
  };
}

test('role searches rotate while both opportunity types stay represented', () => {
  const profiles = [{ current_job_title: 'Data Analyst', preferred_roles: [] }];
  const firstRun = buildSearchQueries(profiles, 10, 0);
  const secondRun = buildSearchQueries(profiles, 10, 1);
  assert.equal(firstRun.length, 10);
  assert.ok(firstRun.some(({ kind }) => kind === 'email_job'));
  assert.ok(firstRun.some(({ kind }) => kind === 'walkin_drive'));
  assert.ok(firstRun.some(({ query }) => query.includes('Data Analyst')));
  assert.ok(!firstRun.some(({ query }) => /site:(?:linkedin|indeed|naukri)\.com/i.test(query)));
  assert.notDeepEqual(firstRun.map(({ query }) => query), secondRun.map(({ query }) => query));
});

test('Brave key resolution prefers the canonical name and ignores blank values', () => {
  assert.equal(resolveBraveSearchApiKey({ BRAVE_SEARCH_API_KEY: ' new-key ', BRAVE_API_KEY: 'old-key' }), 'new-key');
  assert.equal(resolveBraveSearchApiKey({ BRAVE_SEARCH_API_KEY: '  ', BRAVE_API_KEY: 'old-key' }), 'old-key');
  assert.equal(resolveBraveSearchApiKey({ BRAVE_SEARCH_API: 'legacy-key' }), 'legacy-key');
  assert.equal(resolveBraveSearchApiKey({}), '');
});

test('Tavily key resolution prefers TAVILY_API_KEY and accepts the existing TVLY name', () => {
  assert.equal(resolveTavilySearchApiKey({ TAVILY_API_KEY: ' primary ', TVLY_SEARCH_API_KEY: 'legacy' }), 'primary');
  assert.equal(resolveTavilySearchApiKey({ TAVILY_API_KEY: '  ', TVLY_SEARCH_API_KEY: 'existing-key' }), 'existing-key');
  assert.equal(resolveTavilySearchApiKey({}), '');
});

test('resume skills and experience bands contribute safe discovery queries', () => {
  const queries = buildSearchQueries([{
    current_job_title: 'Platform Developer site:outside.example',
    preferred_roles: ['Backend Engineer'],
    skills: [{ name: 'TypeScript' }, 'AWS'],
    total_experience_months: 26,
  }], 50, 0);
  assert.ok(queries.some(({ query }) => query.includes('TypeScript')));
  assert.ok(queries.some(({ query }) => query.includes('1-3 years experience')));
  assert.ok(queries.every(({ query }) => !query.includes('site:outside.example')));
  assert.ok(queries.some(({ kind }) => kind === 'email_job'));
  assert.ok(queries.some(({ kind }) => kind === 'walkin_drive'));
});

test('query generation ends when unique fallback queries are exhausted', () => {
  const queries = buildSearchQueries([], 50, 0);
  assert.ok(queries.length > 0);
  assert.equal(new Set(queries.map(({ query }) => query.toLowerCase())).size, queries.length);
});

test('non-strict over-experience remains partially eligible and strict maximum is rejected', () => {
  const profile = { skills: ['Java'], total_experience_months: 24 };
  const opportunity = {
    title: 'Java Developer',
    required_skills: ['Java'],
    experience_max_months: 12,
    experience_max_is_strict: false,
  };
  const flexible = calculateMatch(profile, opportunity, 'job');
  assert.equal(flexible.eligibility_status, 'partially_eligible');
  assert.match(flexible.explanation, /above the stated/);
  assert.equal(calculateMatch(profile, { ...opportunity, experience_max_is_strict: true }, 'job').eligibility_status, 'ineligible');
});

test('job extraction requires a source-supported email application request', () => {
  const pageText = 'Hiring: Software Developer at Acme Systems. Send your resume to hr@acme.example.';
  const result = validateExtraction(extraction(), pageText, 'https://careers.acme.example/jobs/1', 'careers.acme.example');
  assert.equal(result?.type, 'email_job');
  assert.equal(result?.hrEmail, 'hr@acme.example');
  assert.equal(result?.verificationStatus, 'verified_from_source');

  const unrelatedContact = extraction({ hrEmail: fact('support@acme.example', 'Contact support@acme.example') });
  assert.equal(validateExtraction(unrelatedContact, pageText, 'https://careers.acme.example/jobs/1', 'careers.acme.example'), null);

  const unrelatedEmailBesideApplication = extraction({ hrEmail: fact('support@acme.example', 'Contact support@acme.example') });
  const mixedContacts = `${pageText} For product questions contact support@acme.example.`;
  assert.equal(validateExtraction(unrelatedEmailBesideApplication, mixedContacts, 'https://careers.acme.example/jobs/3', 'careers.acme.example'), null);

  const repeatedAddress = `Hiring: Software Developer at Acme Systems. Contact hr@acme.example for general questions. ${'Details about the company. '.repeat(12)}For applications, send your resume to hr@acme.example.`;
  assert.equal(validateExtraction(extraction(), repeatedAddress, 'https://careers.acme.example/jobs/2', 'careers.acme.example')?.hrEmail, 'hr@acme.example');
});

test('walk-in notices without a date or venue remain unverified', () => {
  const pageText = 'Hiring for Software Developer at Acme Systems. Walk-in interview drive.';
  const walkin = extraction({
    opportunityType: 'walkin_drive',
    applicationMethod: 'unknown',
    hrEmail: fact(),
    isHiring: fact(true, 'Hiring'),
    driveDate: fact(),
    venueAddress: fact(),
  });
  const result = validateExtraction(walkin, pageText, 'https://careers.acme.example/events/1', 'careers.acme.example');
  assert.equal(result?.verificationStatus, 'unverified');
  assert.equal(result?.driveStatus, 'unknown');
});

test('restricted source hosts are blocked, including their subdomains', () => {
  assert.equal(isBlockedHost('www.linkedin.com'), true);
  assert.equal(isBlockedHost('jobs.indeed.com'), true);
  assert.equal(isBlockedHost('naukri.com'), true);
  assert.equal(isBlockedHost('careers.example.com'), false);
});

test('approved source hosts include subdomains but not lookalike suffixes', () => {
  const approved = ['example.com'];
  assert.equal(isAllowedSourceHost('example.com', approved), true);
  assert.equal(isAllowedSourceHost('jobs.example.com', approved), true);
  assert.equal(isAllowedSourceHost('notexample.com', approved), false);
  assert.equal(isAllowedSourceHost('jobs.example.com.attacker.test', approved), false);
});

test('source URL normalization preserves job identifiers and removes tracking variants', () => {
  assert.equal(
    normalizeSourceUrl('https://jobs.example.com/opening?id=42&utm_source=brave&gclid=ad#details'),
    'https://jobs.example.com/opening?id=42',
  );
});
