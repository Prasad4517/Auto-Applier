'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createAshbyProvider } = require('../src/modules/discovery/providers/ashby-provider');
const { createGreenhouseProvider } = require('../src/modules/discovery/providers/greenhouse-provider');
const { createLeverProvider } = require('../src/modules/discovery/providers/lever-provider');
const { DiscoveryProviderError, parsePublishedAt } = require('../src/modules/discovery/providers/provider-utils');
const { extractJobFacts, experienceRequirement, findEmailApplication, passingYears, passingYearsAreStrict } = require('../src/modules/discovery/job-extraction');
const { calculateMatch } = require('../src/modules/discovery/matching-service');
const { checkpointDelayMs, makeJobValues, mergeSourceUrls, sourceIsApproved } = require('../src/modules/discovery/multi-source-service');
const { normalizeAtsJob } = require('../src/modules/discovery/normalize-ats-job');
const { validateSourceValues } = require('../src/modules/discovery/source-registry-service');
const { classifyFreshness } = require('../src/modules/discovery/freshness');
const { assessJobRisk } = require('../src/modules/discovery/risk-assessment');
const { compareJobs, reviewDuplicate } = require('../src/modules/discovery/duplicate-review-service');
const opportunityService = require('../src/modules/discovery/opportunity-service');

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function source(source_type = 'greenhouse') {
  return {
    source_type,
    source_key: `${source_type}:acme-india`,
    company_name: 'Acme India',
    board_identifier: 'acme-india',
    country: 'India',
  };
}

test('Greenhouse adapter requests published job content and accepts its jobs schema', async () => {
  let requestedUrl;
  const provider = createGreenhouseProvider({
    fetchImpl: async (url) => { requestedUrl = new URL(url); return jsonResponse({ jobs: [{ id: 17, title: 'Java Developer' }] }); },
  });

  const jobs = await provider.fetchJobs(source());
  assert.equal(requestedUrl.hostname, 'boards-api.greenhouse.io');
  assert.equal(requestedUrl.searchParams.get('content'), 'true');
  assert.equal(jobs[0].id, 17);
  const empty = createGreenhouseProvider({ fetchImpl: async () => jsonResponse({ jobs: [] }) });
  assert.deepEqual(await empty.fetchJobs(source()), []);
});

test('Lever adapter accepts array postings and rejects invalid response shapes', async () => {
  const provider = createLeverProvider({ fetchImpl: async () => jsonResponse([{ id: 'lever-1', text: 'Developer' }]) });
  assert.equal((await provider.fetchJobs(source('lever')))[0].id, 'lever-1');

  const malformed = createLeverProvider({ fetchImpl: async () => jsonResponse({ postings: [] }) });
  await assert.rejects(malformed.fetchJobs(source('lever')), (error) => error.code === 'SOURCE_INVALID_RESPONSE');
});

test('Ashby adapter omits unlisted jobs from its public job schema', async () => {
  const provider = createAshbyProvider({
    fetchImpl: async () => jsonResponse({ jobs: [
      { id: 'listed', isListed: true },
      { id: 'hidden', isListed: false },
      { id: 'legacy' },
    ] }),
  });
  assert.deepEqual((await provider.fetchJobs(source('ashby'))).map((job) => job.id), ['listed', 'legacy']);
});

test('ATS adapters reject unsafe identifiers and expose bounded provider errors', async () => {
  const greenhouse = createGreenhouseProvider({ fetchImpl: async () => jsonResponse({ jobs: [] }) });
  await assert.rejects(greenhouse.fetchJobs({ board_identifier: 'x/../../private' }), (error) => error.code === 'SOURCE_IDENTIFIER_INVALID');

  const rejected = createLeverProvider({ fetchImpl: async () => jsonResponse({}, 429) });
  await assert.rejects(rejected.fetchJobs(source('lever')), (error) => error instanceof DiscoveryProviderError && error.retryable);

  const timeout = createAshbyProvider({ fetchImpl: async () => { const error = new Error('hidden detail'); error.name = 'TimeoutError'; throw error; } });
  await assert.rejects(timeout.fetchJobs(source('ashby')), (error) => error.code === 'SOURCE_TIMEOUT' && !error.message.includes('hidden detail'));
});

test('experience and graduation rules handle common posting formats without inferring missing values', () => {
  assert.deepEqual(experienceRequirement('Experience: 1-3 years'), {
    min: 12, max: 36, minStrict: false, maxStrict: false,
  });
  assert.deepEqual(experienceRequirement('2 years to 4 years of experience required'), {
    min: 24, max: 48, minStrict: true, maxStrict: false,
  });
  assert.deepEqual(experienceRequirement('Experience required'), {
    min: null, max: null, minStrict: false, maxStrict: false,
  });
  assert.deepEqual(passingYears('2024-2025 batch candidates can apply; passed out 2024 also accepted; passing year 2024'), [2024, 2025]);
  assert.deepEqual(passingYears('Java Developer openings'), []);
  assert.equal(passingYearsAreStrict('Only 2024 batch candidates are eligible.', [2024]), true);
  assert.equal(passingYearsAreStrict('2024 batch candidates can apply.', [2024]), false);
  assert.equal(parsePublishedAt(1797854400000).precision, 'timestamp');
  assert.equal(parsePublishedAt('2026-12-22').precision, 'day');
  assert.equal(parsePublishedAt('2026-14-42').precision, 'unknown');
});

test('only explicit resume-email instructions become email applications', () => {
  const accepted = findEmailApplication('Interested candidates, send your updated resume to HR [at] acme [dot] com');
  assert.equal(accepted.email, 'hr@acme.com');
  assert.match(accepted.evidence, /updated resume/i);
  assert.equal(findEmailApplication('For questions, contact support@acme.com.'), null);
  assert.equal(findEmailApplication('Pay a registration fee before the interview.'), null);
  assert.equal(findEmailApplication('Interested candidates,\nshare your resume at\ncareers@acme.com')?.email, 'careers@acme.com');
  assert.equal(findEmailApplication('Contact support@acme.com for questions. Send your resume to careers@acme.com.')?.email, 'careers@acme.com');
  assert.ok(extractJobFacts('Pay a registration fee before the interview.').riskFlags.includes('RECRUITMENT_FEE_MENTIONED'));
});

test('ATS normalization preserves email evidence and keeps portal jobs out of email flow', () => {
  const emailJob = normalizeAtsJob({
    id: 17,
    title: 'Java Developer',
    location: { name: 'Pune, Maharashtra, India' },
    content: 'Required skills: Java and Spring Boot. Experience: 1-3 years. 2024 batch. Send your resume to careers@acme.in.',
    absolute_url: 'https://boards.greenhouse.io/acme/jobs/17',
    first_published: '2026-12-21T10:00:00Z',
  }, source());
  assert.equal(emailJob.application_method, 'email');
  assert.equal(emailJob.hr_email, 'careers@acme.in');
  assert.equal(emailJob.experience_min_months, 12);
  assert.deepEqual(emailJob.requirements.passing_years, [2024]);
  assert.equal(emailJob.city, 'Pune');
  assert.equal(emailJob.verification_status, 'verified_from_source');
  assert.ok(emailJob.field_evidence.experience.evidence.includes('1-3 years'));
  assert.equal(emailJob.field_evidence.passing_years[0].value, 2024);
  assert.ok(emailJob.field_evidence.required_skills.some((item) => item.value === 'Java'));

  const portalJob = normalizeAtsJob({
    id: 'lever-2', text: 'Backend Developer', categories: { location: 'Remote' },
    descriptionPlain: 'Contact support@acme.in if you have questions.',
    hostedUrl: 'https://jobs.lever.co/acme/lever-2', applyUrl: 'https://jobs.lever.co/acme/lever-2/apply',
    createdAt: 1797854400000,
  }, source('lever'));
  assert.equal(portalJob.application_method, 'website');
  assert.equal(portalJob.hr_email, null);
  assert.equal(portalJob.application_url, 'https://jobs.lever.co/acme/lever-2/apply');
});

test('passing year matching keeps unknown education separate from strict mismatch', () => {
  const opportunity = {
    title: 'Java Developer',
    required_skills: ['Java'],
    passing_years: [2024],
    graduation_years_are_strict: true,
  };
  const confirmedRole = { skills: ['Java'], current_job_title: 'Java Developer' };
  assert.equal(calculateMatch({ ...confirmedRole, education: [] }, opportunity, 'job').eligibility_status, 'partially_eligible');
  assert.equal(calculateMatch({ ...confirmedRole, education: [{ passing_year: 2023 }] }, opportunity, 'job').eligibility_status, 'ineligible');
  assert.equal(calculateMatch({ ...confirmedRole, education: [{ passing_year: 2024 }] }, opportunity, 'job').eligibility_status, 'eligible');
  assert.equal(calculateMatch({ ...confirmedRole, education: [{ passing_year: 2023 }] }, { ...opportunity, graduation_years_are_strict: false }, 'job').eligibility_status, 'partially_eligible');
});

test('matching scores confirmed dimensions and reports unknown data coverage separately', () => {
  const profile = {
    current_job_title: 'Java Developer',
    total_experience_months: 24,
    skills: ['Java'],
    preferred_locations: ['Pune, India'],
    education: [{ degree: "Bachelor's degree", specialization: 'Computer Science', passing_year: 2024 }],
  };
  const opportunity = {
    title: 'Java Developer',
    city: 'Pune',
    required_skills: ['Java', 'Spring Boot'],
    experience_min_months: 12,
    education: ["Bachelor's degree"],
    passing_years: [2024],
    graduation_years_are_strict: true,
  };
  const result = calculateMatch(profile, opportunity);
  assert.equal(result.match_score, 83);
  assert.equal(result.coverage_score, 100);
  assert.equal(result.eligibility_status, 'partially_eligible');
  assert.equal(result.components.find(({ dimension }) => dimension === 'skills').status, 'partial');
  assert.equal(result.components.find(({ dimension }) => dimension === 'education').status, 'matched');
  assert.deepEqual(result.strict_failures, []);

  const unknown = calculateMatch({ skills: [], education: [] }, {
    title: 'Java Developer', city: 'Pune', required_skills: ['Java'], experience_min_months: 12,
    education: ["Bachelor's degree"], passing_years: [2024], graduation_years_are_strict: true,
  });
  assert.equal(unknown.match_score, null);
  assert.equal(unknown.coverage_score, 0);
  assert.equal(unknown.eligibility_status, 'unknown');
  assert.equal(unknown.uncertainties.length, 6);
  assert.deepEqual(unknown.strict_failures, []);

  const institutionOnly = calculateMatch({
    current_job_title: 'Java Developer', skills: ['Java'],
    education: [{ degree: 'Diploma', institution: "Bachelor's degree Institute" }],
  }, { title: 'Java Developer', required_skills: ['Java'], education: ["Bachelor's degree"] });
  assert.equal(institutionOnly.components.find(({ dimension }) => dimension === 'education').status, 'mismatch');
});

test('matching applies strict thresholds independently from score and accepts nested requirement facts', () => {
  const result = calculateMatch({
    current_job_title: 'Java Developer', skills: ['Java'], total_experience_months: 48,
    education: [{ degree: "Bachelor's degree", graduation_year: 2023 }],
  }, {
    title: 'Java Developer',
    required_skills: ['Java'],
    requirements: {
      experience_max_months: 36,
      experience_max_is_strict: true,
      passing_years: [2024],
      graduation_years_are_strict: true,
      education: ["Bachelor's degree"],
    },
  });
  assert.equal(result.eligibility_status, 'ineligible');
  assert.equal(result.match_score, 67);
  assert.equal(result.strict_failures.length, 2);
  assert.deepEqual(result.components.filter(({ status }) => status === 'mismatch').map(({ dimension }) => dimension), ['experience', 'passing_year']);

  const minimumOpportunity = { title: 'Java Developer', experience_min_months: 24, experience_min_is_strict: true };
  const shortProfile = { current_job_title: 'Java Developer', total_experience_months: 12 };
  assert.equal(calculateMatch(shortProfile, minimumOpportunity).eligibility_status, 'ineligible');
  assert.equal(calculateMatch(shortProfile, { ...minimumOpportunity, experience_min_is_strict: false }).eligibility_status, 'partially_eligible');
});

test('discovery source permission defaults closed and requires a review reference to enable', () => {
  const pending = validateSourceValues({ source_type: 'greenhouse', company_name: 'Acme', board_identifier: 'acme' });
  assert.equal(pending.enabled, false);
  assert.equal(pending.permission_status, 'pending_review');
  assert.throws(() => validateSourceValues({
    source_type: 'greenhouse', company_name: 'Acme', board_identifier: 'acme',
    permission_status: 'approved', enabled: true,
  }), (error) => error.code === 'DISCOVERY_PERMISSION_REFERENCE_REQUIRED');

  const approved = validateSourceValues({
    source_type: 'greenhouse', company_name: 'Acme', board_identifier: 'acme',
    permission_status: 'approved', permission_reference: 'reviewed source terms', enabled: true,
  });
  assert.equal(approved.enabled, true);
  const blocked = validateSourceValues({
    source_type: 'greenhouse', company_name: 'Acme', board_identifier: 'acme',
    permission_status: 'blocked', permission_reference: 'not authorized', enabled: true,
  });
  assert.equal(blocked.enabled, false);
  assert.equal(sourceIsApproved({ enabled: false, permission_status: 'approved', permission_reference: 'reviewed terms' }), false);
  assert.equal(sourceIsApproved({ enabled: true, permission_status: 'approved', permission_reference: '  ' }), false);
  assert.equal(sourceIsApproved({ enabled: true, permission_status: 'approved', permission_reference: 'reviewed terms' }), true);
});

test('source checkpoints use configured intervals and bounded retry backoff', () => {
  const registered = { scan_interval_minutes: 180 };
  assert.equal(checkpointDelayMs(registered, 0), 180 * 60 * 1000);
  assert.equal(checkpointDelayMs(registered, 1), 360 * 60 * 1000);
  assert.equal(checkpointDelayMs(registered, 4), 24 * 60 * 60 * 1000);
  assert.equal(checkpointDelayMs(registered, 8), 24 * 60 * 60 * 1000);
});

test('job observations preserve the original posting date and merge source URLs', () => {
  const originalPostedAt = new Date('2026-12-01T10:00:00.000Z');
  const laterPostedAt = new Date('2026-12-20T10:00:00.000Z');
  const normalized = normalizeAtsJob({
    id: 17,
    title: 'Java Developer',
    location: { name: 'Pune' },
    content: 'Apply using the company career portal.',
    absolute_url: 'https://boards.greenhouse.io/acme/jobs/17',
    first_published: laterPostedAt.toISOString(),
  }, source());
  const values = makeJobValues(normalized, {
    posted_at: originalPostedAt,
    posted_at_precision: 'timestamp',
    first_seen_at: new Date('2026-12-02T10:00:00.000Z'),
    source_urls: ['https://careers.acme.in/jobs/17'],
  }, new Date('2026-12-22T10:00:00.000Z'));
  assert.equal(values.posted_at, originalPostedAt);
  assert.deepEqual(values.source_urls, ['https://careers.acme.in/jobs/17', 'https://boards.greenhouse.io/acme/jobs/17']);
  assert.deepEqual(mergeSourceUrls('not-json', 'https://jobs.acme.in/role'), ['https://jobs.acme.in/role']);
});

test('freshness classification respects timestamp boundaries and treats date-only evidence conservatively', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');
  assert.equal(classifyFreshness(new Date('2026-12-20T12:00:00.000Z'), 'timestamp', now).status, 'fresh');
  assert.equal(classifyFreshness(new Date('2026-12-20T11:59:59.000Z'), 'timestamp', now).status, 'recent');
  assert.equal(classifyFreshness(new Date('2026-12-15T12:00:00.000Z'), 'timestamp', now).status, 'recent');
  assert.equal(classifyFreshness(new Date('2026-12-15T11:59:59.000Z'), 'timestamp', now).status, 'old');
  assert.equal(classifyFreshness(new Date('2026-12-21T00:00:00.000Z'), 'day', now).status, 'fresh');
  assert.equal(classifyFreshness(new Date('2026-12-20T00:00:00.000Z'), 'day', now).status, 'recent');
  assert.equal(classifyFreshness(null, 'unknown', now).status, 'unknown');
  assert.equal(classifyFreshness(null, 'timestamp', now).status, 'unknown');
  assert.equal(classifyFreshness('not a date', 'timestamp', now).status, 'unknown');
  assert.equal(classifyFreshness(new Date('2026-12-23T00:00:00.000Z'), 'timestamp', now).status, 'unknown');
  assert.equal(classifyFreshness(new Date('2026-12-01T00:00:00.000Z'), 'unknown', now).status, 'unknown');
});

test('risk review blocks fee requests and flags uncertain email signals without treating them as proof', () => {
  assert.deepEqual(assessJobRisk({ description: 'Pay a registration fee before the interview.', hrEmail: 'hr@acme.in', sourceUrl: 'https://acme.in/jobs/1' }), {
    risk_status: 'blocked', risk_flags: ['RECRUITMENT_FEE_REQUEST'],
  });
  assert.equal(assessJobRisk({ description: 'Pay Rs. 500 before interview confirmation.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'blocked');
  assert.equal(assessJobRisk({ description: 'Pay Rs. 500.50 before interview confirmation.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'blocked');
  assert.equal(assessJobRisk({ description: 'Candidates pay INR 1,500 for job registration.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'blocked');
  assert.equal(assessJobRisk({ description: 'Payment of Rs. 500 is due before interview confirmation.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'blocked');
  assert.equal(assessJobRisk({ description: 'Candidates are not required to pay Rs. 500 before interview confirmation.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'clear');
  assert.equal(assessJobRisk({ description: 'The registration fee is waived.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'clear');
  assert.equal(assessJobRisk({ description: 'No registration fee is charged.', hrEmail: 'careers@acme.in', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'clear');
  assert.equal(assessJobRisk({ description: 'No registration fee, but candidates pay a processing fee.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'blocked');
  const freeMail = assessJobRisk({ description: 'Send your resume to acmejobs@gmail.com.', hrEmail: 'acmejobs@gmail.com', sourceUrl: 'https://acme.in/jobs/1' });
  assert.equal(freeMail.risk_status, 'review_required');
  assert.ok(freeMail.risk_flags.includes('FREE_MAIL_RECIPIENT'));
  const mismatch = assessJobRisk({ description: 'Email your resume to hr@different.org.', hrEmail: 'hr@different.org', sourceUrl: 'https://acme.in/jobs/1', sourceType: 'brave' });
  assert.ok(mismatch.risk_flags.includes('EMAIL_SOURCE_DOMAIN_MISMATCH'));
  const ats = assessJobRisk({ description: 'Email your resume to hr@acme.in.', hrEmail: 'hr@acme.in', sourceUrl: 'https://boards.greenhouse.io/acme/jobs/1', sourceType: 'ats' });
  assert.equal(ats.risk_status, 'clear');
  assert.equal(assessJobRisk({ description: 'WhatsApp only: wa.me/1234567890', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'review_required');
  assert.equal(assessJobRisk({ description: 'Java developer. Apply through our careers portal.', sourceUrl: 'https://acme.in/jobs/1' }).risk_status, 'clear');
});

test('duplicate review flags only strong same-company evidence and never merges postings', () => {
  const first = {
    id: 'a', company_name: 'Acme', title: 'Java Developer', city: 'Pune',
    description: 'Build Java and Spring Boot services. 2 years experience. Send resume to careers@acme.in.',
    source_url: 'https://acme.in/jobs/java-1', requisition_id: 'REQ-7',
  };
  const second = {
    id: 'b', company_name: 'Acme', title: 'Java Developer', city: 'Pune',
    description: 'Build Java and Spring Boot services. 2 years experience. Send resume to jobs@acme.in.',
    source_url: 'https://jobs.acme.in/java-1',
  };
  assert.equal(compareJobs(first, second)?.reason, 'same_company_title_location_and_similar_description');
  assert.equal(compareJobs(first, { ...second, id: 'c', title: 'Senior Java Architect', city: 'Bengaluru', description: 'Lead cloud architecture.' }), null);
  assert.equal(compareJobs(first, { ...second, id: 'd', company_name: 'Other Co' }), null);
  assert.equal(compareJobs(first, { ...second, id: 'f', company_name: 'Other Co', source_url: 'https://acme.in/jobs/java-1?utm_source=brave' })?.reason, 'same_source_url');
  assert.equal(compareJobs(first, { ...second, id: 'e', requisition_id: 'REQ-7' })?.reason, 'same_requisition_id');
});

test('HR email draft and manual sent endpoints stay blocked until Gmail and automatic-send consent exist', async () => {
  await assert.rejects(opportunityService.createApplicationDraft('not-used', 'not-used'), (error) => error.code === 'GMAIL_CONNECTION_REQUIRED');
  await assert.rejects(opportunityService.markApplicationSent('not-used', 'not-used'), (error) => error.code === 'GMAIL_CONNECTION_REQUIRED');
});

test('duplicate review rejects invalid identifiers and decisions before touching stored records', async () => {
  await assert.rejects(reviewDuplicate('invalid-id', 'confirmed_same', 'reviewer'), (error) => error.code === 'INVALID_DUPLICATE_CANDIDATE_ID');
  await assert.rejects(reviewDuplicate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'merge', 'reviewer'), (error) => error.code === 'INVALID_DUPLICATE_DECISION');
});
