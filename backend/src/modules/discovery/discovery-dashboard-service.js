'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const {
  DISCOVERY_DASHBOARD_DEFAULT_PAGE_SIZE,
  DISCOVERY_DASHBOARD_MAX_PAGE,
  DISCOVERY_DASHBOARD_MAX_PAGE_SIZE,
  DISCOVERY_DASHBOARD_MAX_RANGE_DAYS,
  DISCOVERY_DASHBOARD_PERIODS,
  DISCOVERY_HEALTH_STATUSES,
  DISCOVERY_PROVIDER_TYPES,
  DISCOVERY_SOURCE_TYPES,
  DISCOVERY_TARGET_PROFILE_EMAIL,
} = require('../../constants/discovery-constants');
const {
  sequelize,
  DiscoveryRun,
  DiscoveryQueryMetric,
  DiscoverySource,
  DiscoverySourceCheckpoint,
  DiscoveryProviderUsage,
  JobDuplicateCandidate,
  Job,
  JobObservation,
  User,
  UserProfile,
} = require('../../models');

const RUN_SUM_FIELDS = Object.freeze([
  'api_requests', 'results_seen', 'pages_processed', 'jobs_saved', 'drives_saved', 'queries_executed',
  'results_returned', 'unique_jobs_discovered', 'verified_jobs', 'fresh_jobs', 'email_application_jobs',
  'portal_application_jobs', 'walkin_drives', 'duplicate_candidates', 'rejected_results', 'provider_failures',
  'failed_requests', 'credits_consumed', 'extraction_attempts', 'extraction_successes',
  'jobs_with_duplicate_candidate', 'evaluated_matches', 'relevant_matches',
]);
const QUALITY_METRICS = Object.freeze({
  extractionSuccessRate: ['extraction_successes', 'extraction_attempts'],
  sourceVerificationRate: ['verified_jobs', 'extraction_successes'],
  emailDiscoveryRate: ['email_application_jobs', 'verified_jobs'],
  duplicateCandidateRate: ['jobs_with_duplicate_candidate', 'extraction_successes'],
  relevanceRate: ['relevant_matches', 'evaluated_matches'],
  freshnessRate: ['fresh_jobs', 'verified_jobs'],
  failureRate: ['failed_requests', 'api_requests'],
});

function invalidFilter(message) {
  return new AppError(400, 'INVALID_DISCOVERY_DASHBOARD_FILTER', message);
}

function safeCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function parseUtcDate(value, field, endOfDay = false) {
  if (typeof value !== 'string' || value.trim() === '') throw invalidFilter(`${field} must be a valid UTC date.`);
  const input = value.trim();
  let date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    date = new Date(`${input}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  } else if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) {
    date = new Date(input);
  } else {
    throw invalidFilter(`${field} must use an ISO date or include an explicit UTC offset.`);
  }
  if (!Number.isFinite(date.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(input) && date.toISOString().slice(0, 10) !== input)) {
    throw invalidFilter(`${field} must be a valid calendar date.`);
  }
  return date;
}

function parsePositiveInteger(value, field, fallback, maximum) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw invalidFilter(`${field} must be a positive integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) throw invalidFilter(`${field} must be between 1 and ${maximum}.`);
  return parsed;
}

function parseDashboardFilters(query = {}, now = new Date()) {
  const current = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(current.getTime())) throw new TypeError('A valid current time is required.');
  const period = query.period || (query.from || query.to ? 'custom' : '7d');
  if (!DISCOVERY_DASHBOARD_PERIODS.includes(period)) throw invalidFilter('Choose today, 24h, 7d, 30d, or custom.');
  if (period !== 'custom' && (query.from || query.to)) throw invalidFilter('Custom dates require period=custom.');

  let from;
  let to = new Date(current);
  if (period === 'today') {
    from = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()));
  } else if (period === '24h') {
    from = new Date(current.getTime() - 24 * 60 * 60 * 1000);
  } else if (period === '7d') {
    from = new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (period === '30d') {
    from = new Date(current.getTime() - 30 * 24 * 60 * 60 * 1000);
  } else {
    if (!query.from || !query.to) throw invalidFilter('Custom ranges require both from and to dates.');
    from = parseUtcDate(query.from, 'from');
    to = parseUtcDate(query.to, 'to', /^\d{4}-\d{2}-\d{2}$/.test(query.to));
  }
  if (query.from && period !== 'custom') from = parseUtcDate(query.from, 'from');
  if (query.to && period !== 'custom') to = parseUtcDate(query.to, 'to', /^\d{4}-\d{2}-\d{2}$/.test(query.to));
  if (typeof query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.to)
      && query.to === current.toISOString().slice(0, 10)) {
    to = new Date(current);
  }
  if (from.getTime() > to.getTime()) throw invalidFilter('The start date must be earlier than the end date.');
  if (to.getTime() > current.getTime() + 60_000) throw invalidFilter('The end date cannot be in the future.');
  if (to.getTime() - from.getTime() > DISCOVERY_DASHBOARD_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    throw invalidFilter(`Custom ranges cannot exceed ${DISCOVERY_DASHBOARD_MAX_RANGE_DAYS} days.`);
  }

  const provider = query.provider || 'all';
  if (provider !== 'all' && !DISCOVERY_PROVIDER_TYPES.includes(provider)) throw invalidFilter('The provider filter is invalid.');
  const sourceType = query.sourceType || 'all';
  if (sourceType !== 'all' && !DISCOVERY_SOURCE_TYPES.includes(sourceType)) throw invalidFilter('The source type filter is invalid.');
  const status = query.status || 'all';
  if (status !== 'all' && !['running', 'succeeded', 'partial', 'failed'].includes(status)) throw invalidFilter('The run status filter is invalid.');
  return {
    period,
    from,
    to,
    provider,
    sourceType,
    status,
    page: parsePositiveInteger(query.page, 'page', 1, DISCOVERY_DASHBOARD_MAX_PAGE),
    pageSize: parsePositiveInteger(query.pageSize, 'pageSize', DISCOVERY_DASHBOARD_DEFAULT_PAGE_SIZE, DISCOVERY_DASHBOARD_MAX_PAGE_SIZE),
  };
}

function runWhere(filters) {
  const where = { started_at: { [Op.gte]: filters.from, [Op.lte]: filters.to } };
  if (filters.status !== 'all') where.status = filters.status;
  const providerConstraints = [];
  if (filters.provider !== 'all') providerConstraints.push(filters.provider);
  if (filters.sourceType !== 'all') providerConstraints.push(filters.sourceType);
  if (providerConstraints.length === 1) where.provider = providerConstraints[0];
  else if (providerConstraints.length > 1) where.provider = providerConstraints[0] === providerConstraints[1]
    ? providerConstraints[0]
    : { [Op.in]: [] };
  return where;
}

function qualityRate(numerator, denominator) {
  if (!Number.isSafeInteger(denominator) || denominator <= 0 || !Number.isSafeInteger(numerator) || numerator < 0) {
    return { value: null, state: 'insufficient_data', numerator: safeCount(numerator), denominator: safeCount(denominator) };
  }
  return {
    value: Math.round((numerator / denominator) * 10000) / 100,
    state: 'measured',
    numerator,
    denominator,
  };
}

function summarizeAggregate(row = {}) {
  const runCount = safeCount(row.run_count) ?? 0;
  const values = {};
  for (const field of RUN_SUM_FIELDS) {
    const measuredRuns = safeCount(row[`${field}_measured_runs`]) ?? 0;
    values[field] = measuredRuns > 0 ? safeCount(row[field]) : null;
  }
  const quality = {};
  for (const [name, [numeratorField, denominatorField]] of Object.entries(QUALITY_METRICS)) {
    quality[name] = qualityRate(values[numeratorField], values[denominatorField]);
  }
  return { runCount, values, quality };
}

function sourceHealthState(source, checkpoint, latestRun, now = new Date(), joobleConfigured = true) {
  if (source.permission_status === 'blocked') return 'blocked';
  if (source.permission_status !== 'approved' || !String(source.permission_reference || '').trim()) return 'pending_review';
  if (!source.enabled) return 'disabled';
  if (source.source_type === 'jooble' && !joobleConfigured) return 'not_configured';
  if (checkpoint?.next_run_at && new Date(checkpoint.next_run_at).getTime() > now.getTime() && (checkpoint.failure_count || 0) > 0) return 'backoff';
  if (!latestRun && !checkpoint?.last_success_at) return 'never_scanned';
  if (latestRun?.status === 'failed') return 'failed';
  if (latestRun?.status === 'partial' || (checkpoint?.failure_count || 0) > 0) return 'degraded';
  if (latestRun?.status === 'succeeded' || checkpoint?.last_success_at) return 'healthy';
  return 'never_scanned';
}

function aggregateQueryMetricRows(rows = []) {
  const totals = {};
  for (const row of rows) {
    for (const field of ['queries_attempted', 'results_returned', 'failed_requests', 'extraction_attempts', 'extraction_successes', 'verified_jobs', 'fresh_verified_jobs', 'email_application_jobs', 'duplicate_candidates', 'jobs_with_duplicate_candidate', 'rejected_results', 'evaluated_matches', 'relevant_matches', 'credits_consumed']) {
      totals[field] = (totals[field] || 0) + (safeCount(row[field]) || 0);
    }
  }
  const rates = {
    extractionSuccessRate: qualityRate(totals.extraction_successes || 0, totals.extraction_attempts || 0),
    sourceVerificationRate: qualityRate(totals.verified_jobs || 0, totals.extraction_successes || 0),
    emailDiscoveryRate: qualityRate(totals.email_application_jobs || 0, totals.verified_jobs || 0),
    duplicateCandidateRate: qualityRate(totals.jobs_with_duplicate_candidate || 0, totals.extraction_successes || 0),
    relevanceRate: qualityRate(totals.relevant_matches || 0, totals.evaluated_matches || 0),
    freshnessRate: qualityRate(totals.fresh_verified_jobs || 0, totals.verified_jobs || 0),
    failureRate: qualityRate(totals.failed_requests || 0, (totals.queries_attempted || 0) + (totals.extraction_attempts || 0)),
  };
  return { totals, rates };
}

function createDiscoveryDashboardService({
  runModel = DiscoveryRun,
  queryMetricModel = DiscoveryQueryMetric,
  sourceModel = DiscoverySource,
  checkpointModel = DiscoverySourceCheckpoint,
  usageModel = DiscoveryProviderUsage,
  duplicateModel = JobDuplicateCandidate,
  jobModel = Job,
  observationModel = JobObservation,
  userModel = User,
  profileModel = UserProfile,
  db = sequelize,
  serviceSettings = settings,
  now = () => new Date(),
} = {}) {
  async function sumRuns(where) {
    const attributes = [[db.fn('COUNT', db.col('id')), 'run_count']];
    for (const field of RUN_SUM_FIELDS) {
      attributes.push([db.fn('SUM', db.col(field)), field]);
      attributes.push([db.fn('COUNT', db.col(field)), `${field}_measured_runs`]);
    }
    const row = await runModel.findOne({ where, attributes, raw: true });
    return summarizeAggregate(row || {});
  }

  async function getActivity(where) {
    const dayExpression = db.fn('DATE', db.col('started_at'));
    const rows = await runModel.findAll({
      where,
      attributes: [
        [dayExpression, 'date'],
        'provider',
        [db.fn('SUM', db.col('jobs_saved')), 'new_jobs'],
        [db.fn('SUM', db.col('unique_jobs_discovered')), 'jobs_observed'],
        [db.fn('SUM', db.col('results_returned')), 'results_returned'],
        [db.fn('COUNT', db.col('id')), 'run_count'],
      ],
      group: [dayExpression, 'provider'],
      order: [[dayExpression, 'ASC'], ['provider', 'ASC']],
      raw: true,
    });
    return rows.map((row) => ({
      date: String(row.date).slice(0, 10),
      provider: row.provider,
      newJobs: safeCount(row.new_jobs) ?? 0,
      jobsObserved: safeCount(row.jobs_observed),
      resultsReturned: safeCount(row.results_returned),
      runCount: safeCount(row.run_count) ?? 0,
    }));
  }

  async function getProviderPerformance(filters) {
    const where = runWhere(filters);
    const attributes = [
      'provider', [db.fn('COUNT', db.col('id')), 'run_count'],
      ...RUN_SUM_FIELDS.map((field) => [db.fn('SUM', db.col(field)), field]),
      ...RUN_SUM_FIELDS.map((field) => [db.fn('COUNT', db.col(field)), `${field}_measured_runs`]),
    ];
    const rows = await runModel.findAll({ where, attributes, group: ['provider'], order: [['provider', 'ASC']], raw: true });
    return rows.map((row) => {
      const metrics = summarizeAggregate(row);
      return {
        provider: row.provider,
        runCount: metrics.runCount,
        resultsReturned: metrics.values.results_returned,
        jobsDiscovered: metrics.values.unique_jobs_discovered,
        newJobs: metrics.values.jobs_saved,
        verifiedJobs: metrics.values.verified_jobs,
        relevantMatches: metrics.values.relevant_matches,
        evaluatedMatches: metrics.values.evaluated_matches,
        creditsConsumed: metrics.values.credits_consumed,
        failedRequests: metrics.values.failed_requests,
        quality: metrics.quality,
      };
    });
  }

  async function getQueryPerformance(filters) {
    const where = { created_at: { [Op.gte]: filters.from, [Op.lte]: filters.to } };
    if (filters.provider !== 'all' && filters.sourceType !== 'all' && filters.provider !== filters.sourceType) where.provider = { [Op.in]: [] };
    else if (filters.provider !== 'all') where.provider = filters.provider;
    else if (filters.sourceType !== 'all') where.provider = filters.sourceType;
    const rows = await queryMetricModel.findAll({
      where,
      attributes: [
        'provider', 'query_kind', 'cohort_hash',
        [db.fn('SUM', db.col('queries_attempted')), 'query_runs'],
        [db.fn('COUNT', db.fn('DISTINCT', db.col('query_hash'))), 'query_group_count'],
        ...['queries_attempted', 'results_returned', 'failed_requests', 'extraction_attempts', 'extraction_successes', 'verified_jobs', 'fresh_verified_jobs', 'email_application_jobs', 'duplicate_candidates', 'jobs_with_duplicate_candidate', 'rejected_results', 'evaluated_matches', 'relevant_matches', 'credits_consumed'].map((field) => [db.fn('SUM', db.col(field)), field]),
      ],
      group: ['provider', 'query_kind', 'cohort_hash'],
      order: [[db.fn('SUM', db.col('relevant_matches')), 'DESC'], ['query_kind', 'ASC'], ['cohort_hash', 'ASC']],
      limit: filters.pageSize + 1,
      offset: (filters.page - 1) * filters.pageSize,
      raw: true,
    });
    const hasMore = rows.length > filters.pageSize;
    const items = rows.slice(0, filters.pageSize).map((row) => {
      const { totals, rates } = aggregateQueryMetricRows([row]);
      return {
        provider: row.provider,
        queryKind: row.query_kind,
        cohortKey: String(row.cohort_hash || '').slice(0, 10),
        queryRuns: safeCount(row.query_runs) ?? 0,
        queryGroups: safeCount(row.query_group_count) ?? 0,
        ...Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, value || 0])),
        quality: rates,
      };
    });
    return { items, page: filters.page, pageSize: filters.pageSize, hasMore };
  }

  async function getSourceHealth() {
    const current = now();
    const [sourceCount, sources] = await Promise.all([
      sourceModel.count(),
      sourceModel.findAll({
        attributes: ['id', 'source_type', 'company_name', 'country', 'permission_status', 'permission_reference', 'enabled', 'last_scanned_at', 'last_error_code'],
        include: [{ association: 'checkpoint', required: false, attributes: ['last_success_at', 'next_run_at', 'failure_count', 'last_error_code'] }],
        order: [['created_at', 'DESC'], ['id', 'DESC']],
        limit: DISCOVERY_DASHBOARD_MAX_PAGE_SIZE * 5,
      }),
    ]);
    const sourceIds = sources.map((source) => source.id);
    const [runStats, sourceCounts] = await Promise.all([
      sourceIds.length === 0 ? Promise.resolve([]) : runModel.findAll({
        where: { source_id: { [Op.in]: sourceIds } },
        attributes: [
          'source_id',
          [db.fn('SUM', db.col('jobs_saved')), 'new_jobs'],
          [db.fn('SUM', db.col('unique_jobs_discovered')), 'jobs_observed'],
          [db.fn('MAX', db.col('started_at')), 'latest_started_at'],
        ],
        group: ['source_id'],
        raw: true,
      }),
      Promise.all([
        sourceModel.count({ where: { permission_status: 'approved', permission_reference: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: '' }] } } }),
        sourceModel.count({ where: { [Op.or]: [
          { permission_status: 'pending_review' },
          { permission_status: 'approved', [Op.or]: [{ permission_reference: null }, { permission_reference: '' }] },
        ] } }),
        sourceModel.count({ where: { enabled: true, permission_status: 'approved', permission_reference: { [Op.and]: [{ [Op.ne]: null }, { [Op.ne]: '' }] } } }),
        checkpointModel.count({ where: { last_success_at: { [Op.not]: null } } }),
      ]).then(([approved, pending, enabled, successfullyScanned]) => ({ approved, pending, enabled, successfullyScanned })),
    ]);
    const statsBySource = new Map(runStats.map((row) => [row.source_id, row]));
    const latestConditions = runStats.map((row) => ({ source_id: row.source_id, started_at: row.latest_started_at }));
    const latestRuns = latestConditions.length > 0 ? await runModel.findAll({
      where: { [Op.or]: latestConditions },
      attributes: ['source_id', 'started_at', 'status', 'error_code'],
      raw: true,
    }) : [];
    const latestRunBySource = new Map();
    for (const run of latestRuns) latestRunBySource.set(run.source_id, run);
    const sourceRows = sources.map((instance) => {
      const source = instance.get ? instance.get({ plain: true }) : instance;
      const checkpoint = source.checkpoint || null;
      const latestRun = latestRunBySource.get(source.id) || null;
      const country = String(source.country || '').trim().toUpperCase();
      const joobleConfigured = source.source_type !== 'jooble' || Boolean(serviceSettings.joobleApiKeys?.[country]);
      const health = sourceHealthState(source, checkpoint, latestRun, current, joobleConfigured);
      return {
        id: source.id,
        name: source.company_name,
        type: source.source_type,
        country: source.country || null,
        permissionStatus: source.permission_status,
        permissionReferenceAvailable: Boolean(String(source.permission_reference || '').trim()),
        enabled: Boolean(source.enabled),
        health,
        lastScanAt: latestRun?.started_at || source.last_scanned_at || null,
        lastSuccessfulScanAt: checkpoint?.last_success_at || null,
        nextScheduledScanAt: checkpoint?.next_run_at || null,
        lastFailureReason: latestRun?.status === 'failed' || latestRun?.status === 'partial'
          ? (latestRun.error_code || checkpoint?.last_error_code || source.last_error_code || null)
          : (checkpoint?.last_error_code || source.last_error_code || null),
        consecutiveFailures: safeCount(checkpoint?.failure_count) ?? 0,
        jobsObserved: safeCount(statsBySource.get(source.id)?.jobs_observed) ?? 0,
        newJobsDiscovered: safeCount(statsBySource.get(source.id)?.new_jobs) ?? 0,
        inBackoff: health === 'backoff',
      };
    });
    const counts = Object.fromEntries(DISCOVERY_HEALTH_STATUSES.map((status) => [status, sourceRows.filter((row) => row.health === status).length]));
    return {
      total: sourceCount,
      returned: sourceRows.length,
      truncated: sourceCount > sourceRows.length,
      aggregateCounts: sourceCounts,
      counts,
      items: sourceRows,
    };
  }

  async function getCoverage(health) {
    const [providerTypes, locations] = await Promise.all([
      sourceModel.findAll({ attributes: ['source_type'], group: ['source_type'], raw: true }),
      jobModel.findAll({
        attributes: [
          'country', 'city',
          [db.fn('COUNT', db.fn('DISTINCT', db.col('Job.id'))), 'job_count'],
        ],
        include: [{
          model: JobObservation,
          as: 'observations',
          required: true,
          attributes: [],
          where: { source_kind: { [Op.in]: ['registered_source', 'tavily_search'] } },
        }],
        group: ['Job.country', 'Job.city'],
        order: [[db.fn('COUNT', db.fn('DISTINCT', db.col('Job.id'))), 'DESC']],
        limit: 25,
        raw: true,
      }),
    ]);
    const counts = health.counts;
    return {
      sources: {
        registered: health.total,
        approved: health.aggregateCounts.approved,
        enabled: health.aggregateCounts.enabled,
        successfullyScanned: health.aggregateCounts.successfullyScanned,
        pendingReview: health.aggregateCounts.pending,
        backoff: counts.backoff,
        notConfigured: counts.not_configured,
        healthCounts: counts,
        healthCountsPartial: health.truncated,
        providerTypesRepresented: providerTypes.map((row) => row.source_type).sort(),
        locations: locations.map((row) => ({ country: row.country || null, city: row.city || null, observedJobs: safeCount(row.job_count) ?? 0 })),
      },
      truncated: health.truncated,
    };
  }

  async function getBudgetUsage() {
    const month = `${now().toISOString().slice(0, 7)}-01`;
    const rows = await usageModel.findAll({ where: { usage_month: month }, attributes: [
      'provider', 'request_count', 'credits_used', 'credits_reserved',
      'extract_request_count', 'extract_credits_used', 'extract_credits_reserved',
    ], raw: true });
    const usageByProvider = new Map(rows.map((row) => [row.provider, row]));
    return ['tavily', 'brave'].map((provider) => {
      const row = usageByProvider.get(provider) || {};
      const requestLimit = provider === 'tavily' ? serviceSettings.tavilyMonthlyRequestLimit : serviceSettings.braveTransientMonthlyRequestLimit;
      const creditLimit = provider === 'tavily' ? serviceSettings.tavilyMonthlyCreditLimit : null;
      const searchEnabled = Boolean(serviceSettings.enabled && serviceSettings.providerSearchEnabled);
      const credentialConfigured = Boolean(provider === 'tavily' ? serviceSettings.tavilyApiKey : serviceSettings.braveSearchApiKey);
      const status = !searchEnabled ? 'disabled'
        : (!credentialConfigured ? 'not_configured' : (requestLimit > 0 ? 'ready' : 'budget_not_configured'));
      const extractionStatus = provider !== 'tavily' ? null
        : (!searchEnabled || !serviceSettings.tavilyExtractEnabled ? 'disabled'
          : (!credentialConfigured ? 'not_configured'
            : (serviceSettings.tavilyExtractMonthlyRequestLimit > 0 && serviceSettings.tavilyExtractMonthlyCreditLimit > serviceSettings.tavilyCreditSafetyReserve
              ? 'ready' : 'budget_not_configured')));
      return {
        provider,
        status,
        searchEnabled,
        credentialConfigured,
        requestsUsed: safeCount(row.request_count) ?? 0,
        requestsReserved: 0,
        requestLimit,
        creditsUsed: safeCount(row.credits_used) ?? 0,
        creditsReserved: safeCount(row.credits_reserved) ?? 0,
        creditLimit,
        extractionRequestsUsed: safeCount(row.extract_request_count) ?? 0,
        extractionCreditsUsed: safeCount(row.extract_credits_used) ?? 0,
        extractionCreditsReserved: safeCount(row.extract_credits_reserved) ?? 0,
        extractionRequestLimit: provider === 'tavily' ? serviceSettings.tavilyExtractMonthlyRequestLimit : null,
        extractionCreditLimit: provider === 'tavily' ? serviceSettings.tavilyExtractMonthlyCreditLimit : null,
        extractionStatus,
      };
    });
  }

  async function getAlerts(sourceHealth, budgetUsage) {
    const profileCount = await profileModel.count({
      include: [{
        model: userModel,
        as: 'user',
        required: true,
        where: { email: DISCOVERY_TARGET_PROFILE_EMAIL, status: 'active', email_verified_at: { [Op.not]: null } },
        attributes: [],
      }],
    });
    const alerts = [];
    if (!serviceSettings.enabled) alerts.push({ code: 'DISCOVERY_PAUSED', severity: 'warning', message: 'Discovery is paused by its global setting.' });
    if (profileCount === 0) alerts.push({ code: 'TARGET_PROFILE_MISSING', severity: 'attention', message: 'The configured discovery target has no active, verified profile. Complete the profile before personalized discovery.' , action: { label: 'Open profile', to: '/profile' } });
    if (sourceHealth.aggregateCounts.pending > 0) alerts.push({ code: 'SOURCES_PENDING_REVIEW', severity: 'attention', message: `${sourceHealth.aggregateCounts.pending} source(s) are waiting for permission review.` });
    if (sourceHealth.counts.backoff > 0) alerts.push({ code: 'SOURCES_IN_BACKOFF', severity: 'warning', message: `${sourceHealth.counts.backoff} source(s) are waiting before retry.` });
    if (serviceSettings.providerSearchEnabled && !serviceSettings.tavilyApiKey) alerts.push({ code: 'TAVILY_NOT_CONFIGURED', severity: 'warning', message: 'Provider search is enabled but Tavily credentials are not configured.' });
    if (serviceSettings.providerSearchEnabled && !serviceSettings.braveSearchApiKey) alerts.push({ code: 'BRAVE_NOT_CONFIGURED', severity: 'info', message: 'Brave search is enabled but transient preview credentials are not configured.' });
    if (!serviceSettings.tavilyExtractEnabled) alerts.push({ code: 'EXTRACTION_DISABLED', severity: 'info', message: 'Tavily page extraction is disabled.' });
    for (const budget of budgetUsage) {
      if (budget.requestLimit > 0 && budget.requestsUsed + budget.requestsReserved >= budget.requestLimit) {
        alerts.push({ code: `${budget.provider.toUpperCase()}_REQUEST_BUDGET_EXHAUSTED`, severity: 'warning', message: `${budget.provider} has reached its configured request budget.` });
      }
      if (budget.provider === 'tavily' && budget.creditLimit > 0 && budget.creditsUsed + budget.creditsReserved >= budget.creditLimit - serviceSettings.tavilyCreditSafetyReserve) {
        alerts.push({ code: 'TAVILY_CREDIT_BUDGET_EXHAUSTED', severity: 'warning', message: 'Tavily has reached its locally configured credit budget.' });
      }
    }
    return alerts;
  }

  async function getDashboard(query = {}) {
    const filters = parseDashboardFilters(query, now());
    const where = runWhere(filters);
    const [summary, activity, providers, sourceHealth, budgetUsage, pendingDuplicates, latestRun] = await Promise.all([
      sumRuns(where),
      getActivity(where),
      getProviderPerformance(filters),
      getSourceHealth(),
      getBudgetUsage(),
      duplicateModel.count({ where: { status: 'pending' } }),
      runModel.findOne({ where, order: [['started_at', 'DESC']], attributes: ['id', 'provider', 'status', 'error_code', 'started_at', 'finished_at'], raw: true }),
    ]);
    const coverage = await getCoverage(sourceHealth);
    const alerts = await getAlerts(sourceHealth, budgetUsage);
    return {
      filters: { period: filters.period, from: filters.from.toISOString(), to: filters.to.toISOString(), provider: filters.provider, sourceType: filters.sourceType, status: filters.status },
      summary: {
        runCount: summary.runCount,
        metrics: summary.values,
        quality: summary.quality,
        pendingDuplicateReviews: safeCount(pendingDuplicates) ?? 0,
      },
      activity,
      providers,
      coverage: coverage.sources,
      sourceHealth,
      budgetUsage,
      latestRun,
      alerts,
    };
  }

  async function getRuns(query = {}) {
    const filters = parseDashboardFilters(query, now());
    const where = runWhere(filters);
    const result = await runModel.findAndCountAll({
      where,
      attributes: [
        'id', 'provider', 'source_id', 'run_type', 'status', 'api_requests', 'results_seen', 'pages_processed',
        'jobs_saved', 'drives_saved', 'queries_executed', 'results_returned', 'unique_jobs_discovered', 'verified_jobs',
        'fresh_jobs', 'email_application_jobs', 'portal_application_jobs', 'walkin_drives', 'duplicate_candidates',
        'rejected_results', 'provider_failures', 'failed_requests', 'credits_consumed', 'extraction_attempts',
        'extraction_successes', 'jobs_with_duplicate_candidate', 'evaluated_matches', 'relevant_matches',
        'duration_ms', 'error_code', 'started_at', 'finished_at',
      ],
      order: [['started_at', 'DESC'], ['id', 'DESC']],
      limit: filters.pageSize,
      offset: (filters.page - 1) * filters.pageSize,
    });
    const items = result.rows.map((instance) => {
      const row = instance.get ? instance.get({ plain: true }) : instance;
      const values = {};
      for (const field of RUN_SUM_FIELDS) values[field] = safeCount(row[field]);
      const quality = Object.fromEntries(Object.entries(QUALITY_METRICS).map(([name, [numerator, denominator]]) => [name, qualityRate(values[numerator], values[denominator])]));
      return { ...row, metrics: values, quality };
    });
    return { items, total: result.count, page: filters.page, pageSize: filters.pageSize, pageCount: Math.ceil(result.count / filters.pageSize), filters };
  }

  async function getRunDetail(runId) {
    if (typeof runId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)) {
      throw invalidFilter('The run identifier is invalid.');
    }
    const run = await runModel.findByPk(runId);
    if (!run) throw new AppError(404, 'DISCOVERY_RUN_NOT_FOUND', 'The discovery run was not found.');
    const queryMetrics = await queryMetricModel.findAll({
      where: { run_id: runId },
      attributes: [
        'provider', 'query_kind', 'cohort_hash', 'priority_score', 'priority_adjustment', 'priority_reason',
        'queries_attempted', 'results_returned', 'failed_requests', 'extraction_attempts', 'extraction_successes',
        'verified_jobs', 'fresh_verified_jobs', 'email_application_jobs', 'duplicate_candidates',
        'jobs_with_duplicate_candidate', 'rejected_results', 'evaluated_matches', 'relevant_matches', 'credits_consumed',
      ],
      order: [['results_returned', 'DESC']],
      limit: DISCOVERY_DASHBOARD_MAX_PAGE_SIZE + 1,
    });
    const queryRows = queryMetrics.slice(0, DISCOVERY_DASHBOARD_MAX_PAGE_SIZE);
    return {
      run: run.get ? run.get({ plain: true }) : run,
      queryGroups: queryRows.map((instance) => {
        const row = instance.get ? instance.get({ plain: true }) : instance;
        const { rates } = aggregateQueryMetricRows([row]);
        return { ...row, cohortKey: String(row.cohort_hash).slice(0, 10), cohort_hash: undefined, quality: rates };
      }),
      queryGroupsTruncated: queryMetrics.length > DISCOVERY_DASHBOARD_MAX_PAGE_SIZE,
    };
  }

  async function getCoverageMetrics(query = {}) {
    const filters = parseDashboardFilters(query, now());
    const sourceHealth = await getSourceHealth();
    return { filters, ...(await getCoverage(sourceHealth)) };
  }

  async function getHealthMetrics() {
    return getSourceHealth();
  }

  return {
    getDashboard,
    getRuns,
    getRunDetail,
    getProviderPerformance,
    getQueryPerformance,
    getCoverageMetrics,
    getHealthMetrics,
    getSourceHealth,
    parseDashboardFilters: (query) => parseDashboardFilters(query, now()),
  };
}

module.exports = {
  aggregateQueryMetricRows,
  createDiscoveryDashboardService,
  parseDashboardFilters,
  qualityRate,
  runWhere,
  sourceHealthState,
  summarizeAggregate,
};
