'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createProviderQueryService } = require('../src/modules/discovery/provider-query-service');

function fakeRepository() {
  return {
    recoverStaleQueries: async () => 0,
    getRunRotation: async () => 0,
    findQueries: async () => [],
    getFreshProviderUsage: async () => ({}),
    beginQuery: async () => ({ allowed: true, attemptCount: 1 }),
    finishQuery: async () => {},
    failQuery: async () => {},
    saveTavilyResult: async () => true,
    getStatus: async () => ({ usage: [], savedResults: 0, totalQueries: 0, latestQuery: null, ingestionStatus: [] }),
  };
}

test('provider search persists per-run metrics and deduplicates repeated extracted jobs', async () => {
  const storedRuns = [];
  const runModel = {
    create: async (values) => {
      const run = { id: 'run-6f1', ...values, update: async (changes) => Object.assign(run, changes) };
      storedRuns.push(run);
      return run;
    },
  };
  const profile = {
    current_job_title: 'Java Developer',
    skills: ['Java', 'SQL'],
    total_experience_months: 24,
    current_location: 'Pune',
    preferred_locations: ['Pune'],
    preferred_roles: ['Backend Developer'],
    education: [{ degree: 'B.Tech', passing_year: 2024 }],
  };
  const router = {
    get: () => ({ configured: true, getUsage: async () => ({}) }),
    search: async () => ({
      provider: 'tavily',
      canPersistMetadata: true,
      usage: { credits: 3 },
      results: [
        { url: 'https://jobs.example/1', title: 'Java Developer', sourceHost: 'jobs.example', score: 0.9, rank: 1 },
        { url: 'https://jobs.example/2', title: 'Backend Developer', sourceHost: 'jobs.example', score: 0.8, rank: 2 },
      ],
    }),
  };
  const settings = {
    enabled: true,
    providerSearchEnabled: true,
    tavilyApiKey: 'mock-configured',
    braveSearchApiKey: '',
    maxProviderQueriesPerRun: 1,
    queryRepeatAfterHours: 24,
    tavilySearchDepth: 'basic',
    tavilyResultsPerQuery: 5,
    tavilyMaxAgeHours: 48,
    tavilyMonthlyRequestLimit: 100,
    tavilyMonthlyCreditLimit: 100,
    tavilyCreditSafetyReserve: 10,
    braveTransientMonthlyRequestLimit: 0,
    maxBoardCandidatesPerRun: 5,
    tavilyExtractResultsPerRun: 5,
    freshHours: 48,
    recentDays: 7,
  };
  const ingestionService = {
    enabled: true,
    processPendingResults: async ({ metrics }) => {
      const job = {
        id: 'job-1',
        verification_status: 'verified_from_source',
        posted_at: '2026-06-10T11:00:00.000Z',
        posted_at_precision: 'timestamp',
        application_method: 'email',
        hr_email: 'apply@example.test',
        application_url: null,
      };
      metrics.recordPageProcessed();
      metrics.recordOpportunity({
        id: job.id,
        created: true,
        verificationStatus: job.verification_status,
        postedAt: job.posted_at,
        postedAtPrecision: job.posted_at_precision,
        applicationMethod: job.application_method,
        hrEmail: job.hr_email,
      });
      metrics.recordOpportunity({ id: job.id, created: false, verificationStatus: job.verification_status });
      return { status: 'succeeded', requests: 1, resultsProcessed: 2, jobsSaved: 1, failures: 0 };
    },
  };
  const service = createProviderQueryService({
    router,
    repository: fakeRepository(),
    querySettings: settings,
    runModel,
    profileLoader: async () => [profile],
    sourceModel: { findAll: async () => [] },
    queryMetricModel: { bulkCreate: async (rows) => rows },
    runWithLock: async (task) => task(),
    boardDiscovery: { discoverNewCandidates: async () => ({ status: 'succeeded', count: 0 }) },
    ingestionService,
    now: () => new Date('2026-06-10T12:00:00.000Z'),
  });

  const result = await service.runProviderSearch({ provider: 'tavily', runType: 'manual' });

  assert.equal(storedRuns.length, 1);
  assert.equal(storedRuns[0].status, 'succeeded');
  assert.equal(storedRuns[0].provider, 'tavily');
  assert.equal(storedRuns[0].run_type, 'manual');
  assert.equal(storedRuns[0].queries_executed, 1);
  assert.equal(storedRuns[0].results_returned, 2);
  assert.equal(storedRuns[0].unique_jobs_discovered, 1);
  assert.equal(storedRuns[0].jobs_saved, 1);
  assert.equal(storedRuns[0].verified_jobs, 1);
  assert.equal(storedRuns[0].fresh_jobs, 1);
  assert.equal(storedRuns[0].email_application_jobs, 1);
  assert.equal(storedRuns[0].portal_application_jobs, 0);
  assert.equal(storedRuns[0].credits_consumed, 3);
  assert.equal(result.metrics.unique_jobs_discovered, 1);
  assert.equal(result.runId, 'run-6f1');
});

test('Tavily extraction failures persist a failed run with the failure counter', async () => {
  const storedRuns = [];
  const runModel = {
    create: async (values) => {
      const run = { id: 'run-failed', ...values, update: async (changes) => Object.assign(run, changes) };
      storedRuns.push(run);
      return run;
    },
  };
  const settings = {
    enabled: true,
    providerSearchEnabled: true,
    tavilyApiKey: 'mock-configured',
    tavilyExtractEnabled: true,
    tavilyExtractResultsPerRun: 5,
    freshHours: 48,
    recentDays: 7,
  };
  const service = createProviderQueryService({
    router: { get: () => ({ configured: true }) },
    repository: fakeRepository(),
    querySettings: settings,
    runModel,
    runWithLock: async (task) => task(),
    ingestionService: {
      enabled: true,
      processPendingResults: async () => {
        const error = new Error('mock extraction failure');
        error.code = 'TAVILY_EXTRACT_FAILED';
        throw error;
      },
    },
    now: () => new Date('2026-06-10T12:00:02.500Z'),
  });

  await assert.rejects(service.runPendingTavilyIngestion(), { code: 'TAVILY_EXTRACT_FAILED' });

  assert.equal(storedRuns.length, 1);
  assert.equal(storedRuns[0].status, 'failed');
  assert.equal(storedRuns[0].error_code, 'TAVILY_EXTRACT_FAILED');
  assert.equal(storedRuns[0].provider_failures, 1);
  assert.equal(storedRuns[0].duration_ms, 0);
});
