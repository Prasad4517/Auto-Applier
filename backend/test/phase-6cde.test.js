'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseJobPostingJsonLd } = require('../src/modules/discovery/content-extractor');
const { normalizeJobPosting } = require('../src/modules/discovery/normalize-job-posting');
const { normalizeExternalJob } = require('../src/modules/discovery/normalize-external-job');
const { parseFeed } = require('../src/modules/discovery/providers/rss-provider');
const { createJoobleProvider } = require('../src/modules/discovery/providers/jooble-provider');
const { createHackerNewsProvider, publishedAtFromUnixSeconds } = require('../src/modules/discovery/providers/hacker-news-provider');
const { createTavilyExtractProvider } = require('../src/modules/discovery/providers/tavily-extract-provider');
const { validateExtraction } = require('../src/modules/discovery/opportunity-validator');
const { classifySearchResult } = require('../src/modules/discovery/provider-query-engine');
const { validateSourceValues } = require('../src/modules/discovery/source-registry-service');

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function source(type, overrides = {}) {
  return {
    source_type: type,
    source_key: `${type}:test`,
    company_name: 'Example Systems',
    country: 'India',
    result_limit_per_run: 20,
    source_config: {},
    ...overrides,
  };
}

test('JobPosting JSON-LD accepts direct and @graph nodes and ignores malformed scripts', () => {
  const html = `<script type="application/ld+json">{"@type":"JobPosting","title":"Backend Engineer"}</script>
    <script type="application/ld+json">not-json</script>
    <script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":"JobPosting","title":"Java Engineer"}]}</script>`;
  const postings = parseJobPostingJsonLd(html);
  assert.equal(postings.length, 2);
  assert.equal(postings[0].data.title, 'Backend Engineer');
  assert.equal(postings[1].data.title, 'Java Engineer');
});

test('JobPosting normalization preserves evidence, salary ranges, skills, and deadline', () => {
  const description = 'Backend Engineer at Example Systems. Required skills include Java and SQL. Work with platform services and production systems every day.';
  const normalized = normalizeJobPosting({
    data: {
      '@type': 'JobPosting',
      identifier: { value: 'job-42' },
      title: 'Backend Engineer',
      description,
      hiringOrganization: { name: 'Example Systems' },
      skills: ['Java', 'SQL'],
      employmentType: ['FULL_TIME'],
      baseSalary: { currency: 'USD', value: { minValue: 70000, maxValue: 90000, unitText: 'YEAR' } },
      datePosted: '2026-12-01',
      validThrough: '2027-01-31',
      jobLocation: { address: { addressLocality: 'Seattle', addressRegion: 'Washington', addressCountry: 'US' } },
    },
    evidence: JSON.stringify({ title: 'Backend Engineer' }),
  }, {
    sourceUrl: 'https://careers.example.test/jobs/42',
    sourceName: 'tavily:example',
    sourceHost: 'careers.example.test',
  });
  assert.equal(normalized.title, 'Backend Engineer');
  assert.equal(normalized.application_method, 'website');
  assert.equal(normalized.salary_min, 70000);
  assert.equal(normalized.salary_max, 90000);
  assert.equal(normalized.salary_currency, 'USD');
  assert.deepEqual(normalized.required_skills, ['Java', 'SQL']);
  assert.equal(normalized.city, 'Seattle');
  assert.equal(normalized.application_deadline.toISOString(), '2027-01-31T00:00:00.000Z');
  assert.equal(normalized.field_evidence.title.source_field, 'schema.org/JobPosting.title');
});

test('RSS parsing supports RSS and Atom links, bounds items, and rejects entity declarations', () => {
  const xml = `<rss><channel><item><title>Backend Engineer</title><description>${'Open role details and requirements. '.repeat(4)}</description><link>https://jobs.example.test/role/1</link><guid>role-1</guid></item></channel></rss>`;
  const parsed = parseFeed(xml, 'https://feeds.example.test/jobs.xml');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'role-1');
  assert.equal(parsed[0].link, 'https://jobs.example.test/role/1');
  const unsafe = `<rss><channel><item><title>Unsafe post</title><description>${'Job details. '.repeat(10)}</description><link>https://www.linkedin.com/jobs/123</link></item></channel></rss>`;
  assert.equal(parseFeed(unsafe, 'https://feeds.example.test/jobs.xml').length, 0);
  assert.throws(() => parseFeed('<!DOCTYPE x [<!ENTITY e "bad">]><rss/>', 'https://feeds.example.test/jobs.xml'), (error) => error.code === 'RSS_XML_INVALID');
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Java Developer</title><content>${'Current role responsibilities and experience. '.repeat(4)}</content><link rel="alternate" href="https://jobs.example.test/role/2" /></entry></feed>`;
  assert.equal(parseFeed(atom, 'https://feeds.example.test/jobs.xml').length, 1);
});

test('Jooble uses its configured country endpoint and consumes the persisted daily request checkpoint', async () => {
  let requestedUrl = '';
  let payload = null;
  const provider = createJoobleProvider({
    apiKeys: { IN: 'test-key' },
    now: () => new Date('2026-12-23T12:00:00.000Z'),
    fetchImpl: async (url, options) => {
      requestedUrl = String(url);
      payload = JSON.parse(options.body);
      return jsonResponse({ jobs: [{ id: 'j-1', title: 'Engineer' }] });
    },
  });
  const cursor = { cursor: null, update: async (values) => Object.assign(cursor, values) };
  const result = await provider.fetchJobs(source('jooble', {
    source_config: { country_code: 'IN', keywords: 'backend engineer', location: 'Pune' },
  }), { checkpoint: cursor, requestLimit: 1 });
  assert.equal(requestedUrl, 'https://in.jooble.org/api/test-key');
  assert.equal(payload.keywords, 'backend engineer');
  assert.equal(result.apiRequests, 1);
  assert.equal(result.jobs.length, 1);
  assert.deepEqual(JSON.parse(cursor.cursor), { date: '2026-12-23', joobleRequests: 1 });

  cursor.cursor = JSON.stringify({ date: '2026-12-23', joobleRequests: 100 });
  await assert.rejects(provider.fetchJobs(source('jooble', { source_config: { country_code: 'IN', keywords: 'backend', location: 'Pune' } }), { checkpoint: cursor }), (error) => error.code === 'JOOBLE_DAILY_LIMIT_REACHED');
});

test('Hacker News reads one hiring thread and stays within its request bound', async () => {
  const urls = [];
  const provider = createHackerNewsProvider({ fetchImpl: async (url) => {
    urls.push(String(url));
    const id = new URL(url).pathname.split('/').at(-1).replace('.json', '');
    if (id === '123') return jsonResponse({ id: 123, title: 'Ask HN: Who is hiring? December 2026', kids: [1, 2, 3] });
    return jsonResponse({ id: Number(id), time: 1798027200, text: 'Example Systems | Backend Engineer | Pune\nWe are hiring. '.repeat(4) });
  } });
  const result = await provider.fetchJobs(source('hacker_news', { board_identifier: '123', result_limit_per_run: 99 }), { requestLimit: 3 });
  assert.equal(result.apiRequests, 3);
  assert.equal(urls.length, 3);
  assert.equal(result.jobs.length, 2);
  assert.equal(result.jobs[0].threadTitle, 'Ask HN: Who is hiring? December 2026');
  assert.equal(publishedAtFromUnixSeconds(-1), null);
  assert.equal(publishedAtFromUnixSeconds(1798027200), '2026-12-23T12:00:00.000Z');
});

test('Tavily Extract request batches are capped and responses are normalized', async () => {
  let request = null;
  const provider = createTavilyExtractProvider({ apiKey: 'test-key', fetchImpl: async (_url, options) => {
    request = JSON.parse(options.body);
    return jsonResponse({ results: [{ url: 'https://jobs.example.test/1', raw_content: 'Job details' }], failed_results: [{ url: 'https://jobs.example.test/2' }], usage: { credits: 1 } });
  } });
  const urls = Array.from({ length: 8 }, (_, index) => `https://jobs.example.test/${index}`);
  const result = await provider.extract(urls, { depth: 'advanced' });
  assert.equal(request.urls.length, 5);
  assert.equal(request.extract_depth, 'advanced');
  assert.equal(request.include_usage, true);
  assert.equal(result.results[0].rawContent, 'Job details');
  assert.equal(result.failed[0].code, 'TAVILY_EXTRACT_URL_FAILED');
  assert.equal(result.credits, 1);
});

test('search results are classified and new feed sources stay pending and disabled', () => {
  assert.equal(classifySearchResult({ url: 'https://careers.example.test/jobs/backend', title: 'Backend Engineer' }, 'role'), 'career_page');
  assert.equal(classifySearchResult({ url: 'https://boards.greenhouse.io/example', title: 'Example' }, 'career_page'), 'ats_board');
  const jooble = validateSourceValues({
    source_type: 'jooble',
    company_name: 'Example Systems',
    source_config: { country_code: 'IN', keywords: 'backend engineer', location: 'Pune' },
    enabled: false,
  });
  assert.equal(jooble.source_key, 'jooble:in');
  assert.equal(jooble.permission_status, 'pending_review');
  assert.equal(jooble.enabled, false);
  assert.equal(jooble.base_url, 'https://in.jooble.org');
});

test('email intent validation remains explicit and portal jobs require evidence-backed HTTPS application URLs', () => {
  const base = {
    opportunityType: 'job_posting',
    isHiring: { value: true, evidence: 'We are hiring' },
    title: { value: 'Backend Engineer', evidence: 'Backend Engineer' },
    companyName: { value: 'Example Systems', evidence: 'Example Systems' },
    applicationMethod: 'website',
    applicationUrl: { value: 'https://jobs.example.test/role/42/apply', evidence: 'Apply at https://jobs.example.test/role/42/apply' },
    requiredSkills: [], preferredSkills: [], responsibilities: [], education: [], passingYears: [],
    graduationYearsAreStrict: { value: false, evidence: null },
    experienceMinMonths: { value: null, evidence: null }, experienceMaxMonths: { value: null, evidence: null },
    experienceMinIsStrict: { value: false, evidence: null }, experienceMaxIsStrict: { value: false, evidence: null },
  };
  const text = 'We are hiring a Backend Engineer at Example Systems. Apply at https://jobs.example.test/role/42/apply. Work on production systems and APIs.';
  const opportunity = validateExtraction(base, text, null, 'user-submission', { allowMissingSourceUrl: true });
  assert.equal(opportunity.type, 'job_posting');
  assert.equal(opportunity.applicationMethod, 'website');
  assert.equal(opportunity.applicationUrl, 'https://jobs.example.test/role/42/apply');
  assert.equal(validateExtraction({ ...base, applicationUrl: { value: 'http://jobs.example.test/role/42/apply', evidence: 'Apply at http://jobs.example.test/role/42/apply' } }, text.replaceAll('https://', 'http://'), null, 'user-submission', { allowMissingSourceUrl: true }), null);
});

test('Hacker News external posts remain pending review and preserve provenance', () => {
  const normalized = normalizeExternalJob({
    id: 88,
    title: 'Who is hiring? December 2026',
    text: 'Example Systems | Backend Engineer | Pune\nWe are hiring for an experienced backend engineer. '.repeat(3),
    time: 1798027200,
    url: 'https://news.ycombinator.com/item?id=88',
  }, source('hacker_news'));
  assert.equal(normalized.verification_status, 'pending_review');
  assert.equal(normalized.application_method, 'unknown');
  assert.equal(normalized.source_url, 'https://news.ycombinator.com/item?id=88');

  const portalPost = normalizeExternalJob({
    id: 89,
    text: `Example Systems | Backend Engineer | Pune\nWe are hiring for a backend engineer. Apply at https://jobs.example.test/jobs/89. ${'Role requirements and team details. '.repeat(3)}`,
    url: 'https://news.ycombinator.com/item?id=89',
  }, source('hacker_news'));
  assert.equal(portalPost.application_method, 'website');
  assert.equal(portalPost.application_url, 'https://jobs.example.test/jobs/89');
});
