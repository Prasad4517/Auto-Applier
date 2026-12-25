'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createBraveSearchProvider } = require('../src/modules/discovery/providers/brave-search-provider');
const { createTavilySearchProvider } = require('../src/modules/discovery/providers/tavily-search-provider');
const { SearchProviderError } = require('../src/modules/discovery/providers/search-provider-utils');
const { createSearchProviderRouter } = require('../src/modules/discovery/search-provider-router');
const { buildCandidateCohorts, buildSearchQueries, graduationYears } = require('../src/modules/discovery/search-query-generator');
const { queryHash, rankQueries } = require('../src/modules/discovery/query-priority-engine');
const { classifySearchResult, createProviderQueryEngine, estimatedCredits } = require('../src/modules/discovery/provider-query-engine');
const { createDiscoveryScheduler } = require('../src/modules/discovery/discovery-scheduler');

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function profile(overrides = {}) {
  return {
    current_job_title: 'Java Developer',
    skills: [{ name: 'Spring Boot' }, 'SQL'],
    total_experience_months: 24,
    current_location: 'Pune',
    preferred_locations: ['Bengaluru'],
    preferred_roles: ['Backend Developer'],
    education: [{ degree: 'B.Tech', passing_year: 2024 }],
    ...overrides,
  };
}

function fakeRepository({ budgetCode = null, failSearchAfter = null } = {}) {
  const history = new Map();
  const saved = [];
  const reservations = [];
  let providerCalls = 0;
  return {
    history,
    saved,
    reservations,
    getRunRotation: async () => 0,
    findQueries: async (_provider, hashes) => hashes.map((hash) => history.get(hash)).filter(Boolean),
    getFreshProviderUsage: async (_provider, fetchUsage) => (fetchUsage ? fetchUsage() : {}),
    beginQuery: async ({ provider, query, estimatedCredits: credits, budget, providerUsage, at }) => {
      reservations.push({ provider, credits, budget, providerUsage: providerUsage ? structuredClone(providerUsage) : null });
      if (budgetCode) return { allowed: false, code: budgetCode };
      const providerRemaining = providerUsage && Number.isSafeInteger(providerUsage.keyUsage) && Number.isSafeInteger(providerUsage.keyLimit)
        ? Math.max(0, providerUsage.keyLimit - providerUsage.keyUsage - (budget.safetyReserve || 0))
        : null;
      if (provider === 'tavily' && providerRemaining !== null && credits > providerRemaining) {
        return { allowed: false, code: 'TAVILY_PROVIDER_CREDIT_BUDGET_EXHAUSTED' };
      }
      const prior = history.get(query.queryHash);
      const attemptCount = (prior?.attempt_count || 0) + 1;
      history.set(query.queryHash, {
        query_hash: query.queryHash,
        status: 'running',
        attempt_count: attemptCount,
        last_executed_at: at,
        retry_after: null,
      });
      return { allowed: true, attemptCount };
    },
    finishQuery: async ({ query, resultCount, credits, at }) => {
      history.set(query.queryHash, {
        ...history.get(query.queryHash),
        status: 'succeeded', result_count: resultCount, credits_consumed: credits, last_executed_at: at,
      });
    },
    failQuery: async ({ query, code, credits, retryAfter, at }) => {
      history.set(query.queryHash, {
        ...history.get(query.queryHash),
        query_hash: query.queryHash,
        status: 'failed', last_error_code: code, credits_consumed: credits,
        last_executed_at: at, retry_after: retryAfter,
      });
    },
    saveTavilyResult: async (input) => { saved.push(input); return true; },
    recoverStaleQueries: async () => 0,
    markProviderCall: () => { providerCalls += 1; return providerCalls; },
  };
}

function engineSettings(overrides = {}) {
  return {
    maxProviderQueriesPerRun: 1,
    queryRepeatAfterHours: 24,
    tavilySearchDepth: 'basic',
    tavilyResultsPerQuery: 5,
    tavilyMaxAgeHours: 48,
    tavilyMonthlyRequestLimit: 100,
    tavilyMonthlyCreditLimit: 100,
    tavilyCreditSafetyReserve: 10,
    braveTransientMonthlyRequestLimit: 5,
    ...overrides,
  };
}

test('search classification recognizes the documented Greenhouse, Lever EU, and Ashby board hosts', () => {
  for (const url of [
    'https://boards.greenhouse.io/acme/jobs/1',
    'https://job-boards.greenhouse.io/acme/jobs/1',
    'https://jobs.lever.co/acme/123',
    'https://jobs.eu.lever.co/acme/123',
    'https://jobs.ashbyhq.com/acme/123',
  ]) {
    assert.equal(classifySearchResult({ url, title: 'Developer role' }, 'role'), 'ats_board');
  }
  assert.equal(classifySearchResult({ url: 'https://greenhouse.io/acme/jobs/1', title: 'Developer role' }, 'role'), 'career_page');
});

test('Tavily adapter normalizes metadata, includes provider usage, and omits snippets and generated answers', async () => {
  const requests = [];
  let call = 0;
  const provider = createTavilySearchProvider({
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      call += 1;
      return call === 1
        ? jsonResponse({
          results: [{
            url: 'https://careers.example/jobs/42?utm_source=search#apply',
            title: 'Java Developer',
            published_date: '2026-12-21',
            score: 0.91,
            content: 'must not be retained',
          }],
          usage: { credits: 2 },
          request_id: 'request-1',
        })
        : jsonResponse({ key: { usage: 20, limit: 100 }, account: { plan_usage: 40, plan_limit: 1000, current_plan: 'Researcher' } });
    },
  });

  const result = await provider.search('Java Developer jobs', {
    searchDepth: 'advanced', maxResults: 5, maxAgeHours: 48, freshness: 'pw',
    includeDomains: ['careers.example'], excludeDomains: ['social.example'],
  });
  assert.equal(result.results[0].url, 'https://careers.example/jobs/42');
  assert.equal(result.results[0].sourceHost, 'careers.example');
  assert.equal(result.results[0].score, 0.91);
  assert.equal(result.usage.credits, 2);
  assert.equal(Object.hasOwn(result.results[0], 'content'), false);
  assert.equal(requests[0].init.headers.Authorization, 'Bearer test-key');
  const body = JSON.parse(requests[0].init.body);
  assert.equal(body.include_answer, false);
  assert.equal(body.include_raw_content, false);
  assert.equal(body.include_usage, true);
  assert.equal(body.max_age_hours, 48);
  assert.equal(body.include_published_date, true);
  assert.equal(body.time_range, 'week');
  assert.deepEqual(body.include_domains, ['careers.example']);
  assert.deepEqual(body.exclude_domains, ['social.example']);
  assert.equal((await provider.getUsage()).keyLimit, 100);
  assert.match(requests[1].url, /\/usage$/);
});

test('Tavily adapter classifies provider failures without exposing response bodies', async () => {
  const provider = createTavilySearchProvider({ apiKey: 'test-key', fetchImpl: async () => jsonResponse({ detail: { error: 'private diagnostic' } }, 401) });
  await assert.rejects(provider.search('Java jobs'), (error) => error instanceof SearchProviderError
    && error.code === 'TAVILY_AUTH_FAILED' && !error.message.includes('private diagnostic'));
  const unconfigured = createTavilySearchProvider();
  assert.deepEqual(await unconfigured.healthCheck(), { configured: false, healthy: false });
});

test('Brave adapter returns transient snippets and never advertises persistence', async () => {
  let requestUrl;
  const provider = createBraveSearchProvider({
    apiKey: 'test-brave-key',
    fetchImpl: async (url) => {
      requestUrl = new URL(url);
      return jsonResponse({
        query: { more_results_available: true },
        web: { results: [{ url: 'https://jobs.example.com/opening/7', title: 'Java Engineer', description: 'Transient snippet' }] },
      });
    },
  });
  const result = await provider.search('Java jobs', { freshness: 'pd', offset: 2 });
  assert.equal(provider.canPersistMetadata, false);
  assert.equal(result.results[0].snippet, 'Transient snippet');
  assert.equal(result.moreResultsAvailable, true);
  assert.equal(requestUrl.searchParams.get('offset'), '2');
  assert.equal((await provider.getUsage()).supported, false);
});

test('provider router validates its contract and makes provider choice explicit', async () => {
  const invalid = { search: async () => ({ results: [] }) };
  assert.throws(() => createSearchProviderRouter(new Map([['tavily', invalid], ['brave', invalid]])), /required interface/);

  const calls = [];
  const makeProvider = (type) => ({
    type,
    configured: true,
    canPersistMetadata: type === 'tavily',
    search: async () => { calls.push(type); return { results: [], usage: { credits: type === 'tavily' ? 1 : null } }; },
    getUsage: async () => ({}),
    healthCheck: async () => ({ healthy: true }),
    normalizeResponse: (value) => value,
  });
  const router = createSearchProviderRouter(new Map([['tavily', makeProvider('tavily')], ['brave', makeProvider('brave')]]));
  await router.search('tavily', 'Java jobs');
  await router.search('brave', 'Java jobs');
  assert.deepEqual(calls, ['tavily', 'brave']);
});

test('candidate cohorts deduplicate compatible profiles and query generation covers all requested dimensions', () => {
  const cohorts = buildCandidateCohorts([profile(), profile()]);
  assert.equal(cohorts.length, 1);
  assert.equal(cohorts[0].memberCount, 2);
  assert.deepEqual(graduationYears(profile()), [2024]);

  const queries = buildSearchQueries([profile()], 50);
  const kinds = new Set(queries.map((item) => item.kind));
  for (const kind of ['email_job', 'walkin_drive', 'career_page', 'ats_board', 'skill', 'experience', 'location', 'remote', 'graduation_year']) {
    assert.ok(kinds.has(kind), `missing query kind: ${kind}`);
  }
  assert.ok(queries.some((item) => /Pune|Bengaluru/.test(item.query)));
  assert.ok(queries.some((item) => item.query.includes('Java')));
});

test('query generation never includes account identity or resume content', () => {
  const queries = buildSearchQueries([profile({
    current_job_title: 'Nisha Confidential Java Developer',
    skills: ['Nisha Confidential Java'],
    current_location: '123 Nisha Road, Pune',
    preferred_locations: ['Pune'],
    full_name: 'Nisha Confidential',
    email: 'nisha@example.test',
    phone: '+91 9999999999',
    resume_text: 'secret resume sentence',
  })], 50);
  const allQueries = queries.map((item) => item.query).join(' ').toLowerCase();
  for (const forbidden of ['nisha confidential', 'nisha@example.test', '9999999999', 'secret resume sentence', '123 nisha road']) {
    assert.equal(allQueries.includes(forbidden), false);
  }
});

test('recent approved company boards produce prioritized career-page discovery queries', () => {
  const queries = buildSearchQueries([], 50, 0, [
    { company_name: 'Acme Systems', is_new: true },
    { company_name: 'Older Example Ltd', is_new: false },
  ]);
  assert.ok(queries.some((item) => item.newBoard && item.query.includes('Acme Systems')));
  assert.ok(queries.some((item) => !item.newBoard && item.query.includes('Older Example Ltd')));
  assert.equal(rankQueries(queries, [], { now: new Date('2026-12-22T12:00:00Z') })[0].newBoard, true);
});

test('query priority deduplicates equivalent searches and honors success cooldown and failure retry time', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const hash = queryHash('India "Java Developer" jobs');
  const ranked = rankQueries([
    { kind: 'role', query: 'India "Java Developer" jobs', priority: 10 },
    { kind: 'role', query: 'India Java Developer jobs', priority: 9 },
  ], [], { now });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].queryHash, hash);

  assert.equal(rankQueries([{ kind: 'role', query: 'India Java Developer jobs' }], [
    { query_hash: hash, status: 'succeeded', last_executed_at: '2026-12-22T11:30:00Z' },
  ], { now, repeatAfterHours: 24 }).length, 0);
  assert.equal(rankQueries([{ kind: 'role', query: 'India Java Developer jobs' }], [
    { query_hash: hash, status: 'failed', last_executed_at: '2026-12-22T11:30:00Z', retry_after: '2026-12-22T12:15:00Z' },
  ], { now, repeatAfterHours: 24 }).length, 0);
});

test('Tavily engine saves only normalized metadata and accounts provider-reported credits', async () => {
  const repository = fakeRepository();
  const calls = [];
  const router = {
    get: () => ({ configured: true, getUsage: async () => ({}) }),
    search: async (provider, query) => {
      calls.push({ provider, query });
      return {
        provider: 'tavily', canPersistMetadata: true,
        usage: { credits: 2 },
        results: [{
          url: 'https://careers.example/jobs/42', title: 'Java Developer', sourceHost: 'careers.example',
          score: 0.9, rank: 1, publishedAt: '2026-12-21T10:00:00Z',
        }],
      };
    },
  };
  const engine = createProviderQueryEngine({ router, repository, settings: engineSettings(), now: () => new Date('2026-12-22T12:00:00Z') });
  const result = await engine.run({ provider: 'tavily', profiles: [profile()] });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.resultsSaved, 1);
  assert.equal(repository.reservations[0].credits, estimatedCredits('tavily', { searchDepth: 'basic' }));
  assert.equal(repository.saved[0].result.title, 'Java Developer');
  assert.equal(repository.saved[0].queryHash, calls.length ? queryHash(calls[0].query) : null);
  assert.equal(calls[0].provider, 'tavily');
});

test('Tavily reported usage is applied between queries so the external remaining quota is rechecked', async () => {
  const repository = fakeRepository();
  let searchCalls = 0;
  const router = {
    get: () => ({
      configured: true,
      getUsage: async () => ({ keyUsage: 10, keyLimit: 11, accountPlanUsage: 20, accountPlanLimit: 100 }),
    }),
    search: async () => { searchCalls += 1; return { provider: 'tavily', canPersistMetadata: true, usage: { credits: 1 }, results: [] }; },
  };
  const engine = createProviderQueryEngine({ router, repository, settings: engineSettings({ maxProviderQueriesPerRun: 2, tavilyCreditSafetyReserve: 0 }) });
  const result = await engine.run({ provider: 'tavily', profiles: [profile()] });
  assert.equal(repository.reservations.length, 2);
  assert.equal(repository.reservations[0].providerUsage.keyUsage, 10);
  assert.equal(repository.reservations[1].providerUsage.keyUsage, 11);
  assert.equal(repository.reservations[1].providerUsage.accountPlanUsage, 21);
  assert.equal(searchCalls, 1);
  assert.equal(result.status, 'partial');
});

test('Brave engine returns results only for transient preview and never calls persistent result storage', async () => {
  const repository = fakeRepository();
  const router = {
    get: () => ({ configured: true, getUsage: async () => ({}) }),
    search: async () => ({
      provider: 'brave', canPersistMetadata: false,
      usage: { credits: null, requests: 1 },
      results: [{ url: 'https://jobs.example/opening', title: 'Java Developer', snippet: 'temporary result' }],
    }),
  };
  const engine = createProviderQueryEngine({ router, repository, settings: engineSettings() });
  const result = await engine.run({ provider: 'brave', profiles: [profile()], transientResults: true });
  assert.equal(result.transientResults[0].snippet, 'temporary result');
  assert.equal(repository.saved.length, 0);
  assert.equal(repository.reservations[0].budget.monthlyRequestLimit, 5);
  assert.equal([...repository.history.values()][0].result_count, 0);
});

test('provider budget exhaustion stops before any provider request', async () => {
  const repository = fakeRepository({ budgetCode: 'TAVILY_LOCAL_CREDIT_BUDGET_EXHAUSTED' });
  let called = false;
  const router = {
    get: () => ({ configured: true, getUsage: async () => ({}) }),
    search: async () => { called = true; return { results: [], usage: { credits: 1 } }; },
  };
  const engine = createProviderQueryEngine({ router, repository, settings: engineSettings({ tavilySearchDepth: 'advanced' }) });
  const result = await engine.run({ provider: 'tavily', profiles: [profile()] });
  assert.equal(called, false);
  assert.equal(repository.reservations[0].credits, 2);
  assert.equal(result.status, 'skipped');
  assert.equal(result.stopCode, 'TAVILY_LOCAL_CREDIT_BUDGET_EXHAUSTED');
  assert.equal(result.queryMetrics[0].attempted === true, false);
});

test('retryable provider failures charge the conservative estimate and keep failed query on backoff while exploration continues', async () => {
  const repository = fakeRepository();
  let now = new Date('2026-12-22T12:00:00Z');
  let calls = 0;
  const router = {
    get: () => ({ configured: true, getUsage: async () => ({}) }),
    search: async () => {
      calls += 1;
      if (calls === 1) throw new SearchProviderError('tavily', 'TAVILY_TIMEOUT', 503, true);
      return { provider: 'tavily', canPersistMetadata: true, usage: { credits: 1 }, results: [] };
    },
  };
  const engine = createProviderQueryEngine({ router, repository, settings: engineSettings(), now: () => now });
  const first = await engine.run({ provider: 'tavily', profiles: [profile()] });
  assert.equal(first.failures, 1);
  assert.equal(first.queriesAttempted, 1);
  assert.equal(first.creditsConsumed, 1);
  const failedQueryHash = first.queryMetrics.find((metric) => metric.failedRequests > 0)?.queryHash;
  assert.ok(failedQueryHash);
  assert.equal([...repository.history.values()][0].credits_consumed, 1);
  now = new Date('2026-12-22T12:00:30Z');
  const nextRun = await engine.run({ provider: 'tavily', profiles: [profile()] });
  assert.equal(nextRun.status, 'succeeded');
  assert.equal(nextRun.queriesAttempted, 1);
  assert.equal(nextRun.creditsConsumed, 1);
  assert.equal(nextRun.queryMetrics.some((metric) => metric.queryHash === failedQueryHash), false);
  assert.ok(new Date(repository.history.get(failedQueryHash).retry_after) > now);
  assert.equal(calls, 2);
});

test('scheduler retries a failed Tavily cycle after its configured interval and stops cleanly', async () => {
  let firstRun;
  let intervalRun;
  let now = 100;
  let calls = 0;
  const cleared = [];
  const scheduler = createDiscoveryScheduler({
    schedulerSettings: {
      enabled: true,
      intervalMs: 5000,
      providerSearchIntervalMs: 1000,
      sourcePollIntervalMs: 100,
    },
    baseDiscoveryService: { bravePersistenceConfigured: () => false },
    registeredSourceService: { runRegisteredSources: async () => ({ status: 'skipped', sourceRuns: [] }) },
    queryService: {
      canRunTavilySearch: () => true,
      runProviderSearch: async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('mock failure'), { code: 'TAVILY_UNAVAILABLE' });
        return { status: 'succeeded', queriesAttempted: 1, resultsSaved: 2 };
      },
    },
    now: () => now,
    setTimeoutImpl: (callback) => { firstRun = callback; return 1; },
    setIntervalImpl: (callback) => { intervalRun = callback; return 2; },
    clearTimeoutImpl: (id) => cleared.push(id),
    clearIntervalImpl: (id) => cleared.push(id),
    logger: { info() {}, error() {} },
  });
  const stop = scheduler();
  await firstRun();
  assert.equal(calls, 1);
  now = 1200;
  await intervalRun();
  assert.equal(calls, 2);
  await stop();
  assert.deepEqual(cleared, [1, 2]);
});
