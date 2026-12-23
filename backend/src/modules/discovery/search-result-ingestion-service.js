'use strict';

const crypto = require('node:crypto');
const { Op } = require('sequelize');
const settings = require('../../config/discovery-settings');
const {
  DiscoveryProviderUsage,
  DiscoverySearchResult,
  DiscoverySearchResultQuery,
  DiscoverySearchQuery,
  sequelize,
} = require('../../models');
const {
  DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES,
  MAX_TAVILY_EXTRACT_URLS,
  MAX_TAVILY_EXTRACT_RESULTS_PER_RUN,
  RESTRICTED_SOURCE_HOSTS,
} = require('../../constants/discovery-constants');
const { extractPageContent, ContentExtractionError, isAllowedSourceHost, isBlockedHost, normalizeSourceUrl } = require('./content-extractor');
const { createTavilyExtractProvider } = require('./providers/tavily-extract-provider');
const { normalizeJobPosting } = require('./normalize-job-posting');
const { findEmailApplication } = require('./job-extraction');
const { extractOpportunity, OpportunityExtractionError } = require('./opportunity-extractor');
const { validateExtraction } = require('./opportunity-validator');
const { saveNormalizedJob } = require('./multi-source-service');
const discoveryService = require('./discovery-service');
const { createDiscoveryRunMetrics } = require('./discovery-run-metrics');

function currentMonth(now) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function nextAttempt(attempts, now) {
  return new Date(now.getTime() + Math.min(24 * 60 * 60 * 1000, 5 * 60 * 1000 * (2 ** Math.min(Math.max(attempts - 1, 0), 8))));
}

function sourceHost(sourceUrl) {
  try { return new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, '').slice(0, 100); } catch { return 'unknown'; }
}

function safeSourceResult(result) {
  let url;
  try { url = new URL(result.result_url); } catch { return false; }
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return url.protocol === 'https:' && !url.username && !url.password && !isBlockedHost(host)
    && !RESTRICTED_SOURCE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))
    && isAllowedSourceHost(host);
}

async function reserveExtractBudget({ credits, now, config }) {
  if (!config.enabled || config.requestLimit <= 0 || config.creditLimit <= config.safetyReserve) return false;
  const month = currentMonth(now);
  await DiscoveryProviderUsage.findOrCreate({
    where: { provider: 'tavily', usage_month: month },
    defaults: { provider: 'tavily', usage_month: month },
  });
  return sequelize.transaction(async (transaction) => {
    const usage = await DiscoveryProviderUsage.findOne({
      where: { provider: 'tavily', usage_month: month },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const requests = usage.extract_request_count || 0;
    const spent = (usage.credits_used || 0) + (usage.credits_reserved || 0)
      + (usage.extract_credits_used || 0) + (usage.extract_credits_reserved || 0);
    if (requests >= config.requestLimit || spent + credits > config.creditLimit - config.safetyReserve) return false;
    await usage.update({
      extract_request_count: requests + 1,
      extract_credits_reserved: (usage.extract_credits_reserved || 0) + credits,
    }, { transaction });
    return true;
  });
}

async function settleExtractBudget({ credits, reservedCredits, now }) {
  const month = currentMonth(now);
  await DiscoveryProviderUsage.increment({
    extract_credits_used: credits,
    extract_credits_reserved: -reservedCredits,
  }, { where: { provider: 'tavily', usage_month: month } });
}

function jobFromValidatedOpportunity(opportunity, page, overrides = {}) {
  const host = page.canonicalUrl ? sourceHost(page.canonicalUrl) : 'user-submission';
  const sourceName = overrides.sourceName || `tavily:${crypto.createHash('sha256').update(host).digest('hex').slice(0, 12)}`;
  const sourceJobId = overrides.sourceJobId || crypto.createHash('sha256').update(page.canonicalUrl || page.text).digest('hex');
  return {
    title: opportunity.title,
    company_name: opportunity.companyName,
    description: opportunity.description,
    requirements: {
      education: opportunity.education,
      passing_years: opportunity.passingYears,
      graduation_years_are_strict: opportunity.graduationYearsAreStrict,
      experience_min_months: opportunity.experienceMinMonths,
      experience_max_months: opportunity.experienceMaxMonths,
      application_source: sourceHost(page.canonicalUrl),
    },
    required_skills: opportunity.requiredSkills,
    preferred_skills: opportunity.preferredSkills,
    experience_min_months: opportunity.experienceMinMonths,
    experience_max_months: opportunity.experienceMaxMonths,
    experience_min_is_strict: opportunity.experienceMinIsStrict,
    experience_max_is_strict: opportunity.experienceMaxIsStrict,
    salary_currency: 'INR',
    employment_type: opportunity.employmentType,
    work_mode: opportunity.workMode,
    city: opportunity.city,
    state: opportunity.state,
    country: opportunity.country,
    source_name: sourceName,
    source_job_id: sourceJobId,
    source_url: page.canonicalUrl || null,
    source_urls: page.canonicalUrl ? [page.canonicalUrl] : [],
    fingerprint: crypto.createHash('sha256').update(opportunity.fingerprintFields.join('|')).digest('hex'),
    application_method: opportunity.applicationMethod || (opportunity.type === 'email_job' ? 'email' : 'website'),
    hr_email: opportunity.hrEmail || null,
    email_application_evidence: opportunity.emailApplicationEvidence || null,
    application_url: opportunity.applicationUrl,
    salary_text: opportunity.salaryText,
    verification_status: overrides.verificationStatus || opportunity.verificationStatus,
    risk_status: overrides.riskStatus || opportunity.riskStatus,
    risk_flags: overrides.riskFlags || opportunity.riskFlags,
    field_evidence: opportunity.fieldEvidence,
    posted_at: opportunity.postedAt,
    posted_at_precision: opportunity.postedAtPrecision,
    application_deadline: opportunity.applicationDeadline ? new Date(`${opportunity.applicationDeadline}T00:00:00.000Z`) : null,
    first_seen_at: new Date(),
    last_seen_at: new Date(),
    last_verified_at: new Date(),
    job_status: opportunity.jobStatus,
    content_hash: crypto.createHash('sha256').update(page.text).digest('hex'),
    observation_evidence: opportunity.emailApplicationEvidence,
  };
}

function createSearchResultIngestionService({
  provider = null,
  resultModel = DiscoverySearchResult,
  resultQueryModel = DiscoverySearchResultQuery,
  queryModel = DiscoverySearchQuery,
  settings: extractionSettings = settings,
  now = () => new Date(),
} = {}) {
  const extractProvider = provider || createTavilyExtractProvider({
    apiKey: extractionSettings.tavilyApiKey,
    timeoutMs: extractionSettings.requestTimeoutMs * 2,
  });
  const config = {
    enabled: extractionSettings.enabled && extractionSettings.providerSearchEnabled && extractionSettings.tavilyExtractEnabled && Boolean(extractionSettings.tavilyApiKey),
    requestLimit: extractionSettings.tavilyExtractMonthlyRequestLimit,
    creditLimit: extractionSettings.tavilyExtractMonthlyCreditLimit,
    safetyReserve: extractionSettings.tavilyCreditSafetyReserve,
  };

  async function processResult(result, extractedContent, profiles) {
    const page = result.page;
    const rawContent = typeof extractedContent === 'string' && extractedContent.trim().length >= 120
      ? extractedContent.trim().slice(0, extractionSettings.maxPageTextCharacters)
      : page.text;
    const pageForExtraction = { ...page, text: rawContent };
    const host = sourceHost(page.canonicalUrl);
    const normalizedJsonLd = (Array.isArray(page.structuredJobs) ? page.structuredJobs : [])
      .map((entry) => normalizeJobPosting(entry, { sourceUrl: page.canonicalUrl, sourceName: `tavily:${crypto.createHash('sha256').update(host).digest('hex').slice(0, 12)}`, sourceHost: host }))
      .find(Boolean);
    if (normalizedJsonLd) {
      const saved = await saveNormalizedJob(null, normalizedJsonLd, now(), { sourceKind: 'tavily_search', sourceName: normalizedJsonLd.source_name });
      const matchSummary = await discoveryService.persistMatches(profiles, saved.job, 'job');
      return { ...saved, matchSummary };
    }

    const extracted = await extractOpportunity(pageForExtraction);
    const deterministicEmail = findEmailApplication(rawContent);
    if (deterministicEmail && extracted?.isHiring?.value === true
      && typeof extracted.title?.value === 'string' && typeof extracted.companyName?.value === 'string') {
      extracted.opportunityType = 'email_job';
      extracted.applicationMethod = 'email';
      extracted.hrEmail = { value: deterministicEmail.email, evidence: deterministicEmail.evidence };
    }
    const opportunity = validateExtraction(extracted, rawContent, page.canonicalUrl, host);
    if (!opportunity || !['email_job', 'job_posting'].includes(opportunity.type)) return null;
    const normalized = jobFromValidatedOpportunity(opportunity, { ...page, text: rawContent });
    const saved = await saveNormalizedJob(null, normalized, now(), {
      sourceKind: 'tavily_search',
      sourceName: normalized.source_name,
    });
    const matchSummary = await discoveryService.persistMatches(profiles, saved.job, 'job');
    return { ...saved, matchSummary };
  }

  async function processPendingResults({ limit = MAX_TAVILY_EXTRACT_RESULTS_PER_RUN, profiles = null, metrics = null, runId = null } = {}) {
    const ingestionStartedAt = now();
    if (!config.enabled || extractProvider.configured === false) {
      console.info('[discovery][ingestion] Tavily ingestion skipped because extraction is disabled or unconfigured.');
      return { status: 'skipped', code: 'TAVILY_EXTRACT_DISABLED', requests: 0, resultsProcessed: 0, jobsSaved: 0 };
    }
    const maximum = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : extractionSettings.tavilyExtractResultsPerRun, extractionSettings.tavilyExtractResultsPerRun, MAX_TAVILY_EXTRACT_RESULTS_PER_RUN));
    const at = ingestionStartedAt;
    const runMetrics = metrics || createDiscoveryRunMetrics({
      provider: 'tavily',
      startedAt: ingestionStartedAt,
      freshHours: extractionSettings.freshHours,
      recentDays: extractionSettings.recentDays,
    });
    const staleBefore = new Date(at.getTime() - 15 * 60 * 1000);
    const refreshBefore = new Date(at.getTime() - extractionSettings.staleAfterDays * 24 * 60 * 60 * 1000);
    const retentionCutoff = new Date(at.getTime() - extractionSettings.searchResultRetentionDays * 24 * 60 * 60 * 1000);
    await resultModel.update({
      ingestion_status: 'failed',
      last_ingestion_error_code: 'SEARCH_RESULT_INGESTION_INTERRUPTED',
      next_ingestion_at: new Date(at.getTime() + 5 * 60 * 1000),
    }, { where: { ingestion_status: 'running', last_ingestion_attempt_at: { [Op.lt]: staleBefore } } });
    const staleUsage = await DiscoveryProviderUsage.findOne({ where: { provider: 'tavily', usage_month: currentMonth(at) } });
    if (staleUsage?.extract_credits_reserved > 0) await staleUsage.update({ extract_credits_reserved: 0 });
    const results = await resultModel.findAll({
      where: {
        provider: 'tavily',
        result_type: { [Op.in]: ['job_posting', 'career_page'] },
        last_seen_at: { [Op.gte]: retentionCutoff },
        [Op.and]: [
          {
            [Op.or]: [
              { ingestion_status: { [Op.in]: ['pending', 'failed'] } },
              { ingestion_status: 'succeeded', last_ingestion_attempt_at: { [Op.lte]: refreshBefore } },
            ]
          },
          { [Op.or]: [{ next_ingestion_at: null }, { next_ingestion_at: { [Op.lte]: at } }] },
        ],
      },
      order: [['last_seen_at', 'DESC']],
      limit: maximum,
    });
    const eligible = results.filter(safeSourceResult);
    const rejected = results.filter((result) => !safeSourceResult(result));
    if (rejected.length > 0) runMetrics.recordRejectedResult(rejected.length);
    for (const result of rejected) await result.update({ ingestion_status: 'ignored', last_ingestion_error_code: 'SOURCE_HOST_NOT_APPROVED', last_ingestion_attempt_at: at });
    const queryGroupsByResult = new Map();
    if (runId && eligible.length > 0) {
      const resultIds = eligible.map((result) => result.id);
      const associations = await resultQueryModel.findAll({
        where: { search_result_id: { [Op.in]: resultIds }, provider: 'tavily' },
        attributes: ['search_result_id', 'query_hash', 'cohort_hash', 'query_kind'],
      });
      for (const association of associations) {
        if (!queryGroupsByResult.has(association.search_result_id)) queryGroupsByResult.set(association.search_result_id, []);
        queryGroupsByResult.get(association.search_result_id).push({
          queryHash: association.query_hash,
          cohortHash: association.cohort_hash,
          queryKind: association.query_kind,
        });
      }
      const missingHashes = eligible.filter((result) => !queryGroupsByResult.has(result.id))
        .map((result) => result.query_hash).filter(Boolean);
      if (missingHashes.length > 0) {
        const histories = await queryModel.findAll({
          where: { provider: 'tavily', query_hash: { [Op.in]: [...new Set(missingHashes)] } },
          attributes: ['query_hash', 'cohort_hash', 'query_kind'],
        });
        const historyByHash = new Map(histories.map((item) => [item.query_hash, item]));
        for (const result of eligible) {
          if (queryGroupsByResult.has(result.id) || !result.query_hash) continue;
          const history = historyByHash.get(result.query_hash);
          queryGroupsByResult.set(result.id, [{
            queryHash: result.query_hash,
            cohortHash: history?.cohort_hash || null,
            queryKind: history?.query_kind || 'unknown',
          }]);
        }
      }
    }
    const groupsForResult = (result) => queryGroupsByResult.get(result.id) || [];
    console.info('[discovery][ingestion] Tavily ingestion started.', {
      candidateResults: results.length,
      eligibleResults: eligible.length,
      rejectedResults: rejected.length,
      configuredLimit: maximum,
    });
    const loadedProfiles = profiles || await discoveryService.loadDiscoveryProfiles();
    let requests = 0;
    let resultsProcessed = 0;
    let jobsSaved = 0;
    let failures = 0;

    const batchTotal = Math.ceil(eligible.length / MAX_TAVILY_EXTRACT_URLS);
    for (let offset = 0; offset < eligible.length; offset += MAX_TAVILY_EXTRACT_URLS) {
      const batch = eligible.slice(offset, offset + MAX_TAVILY_EXTRACT_URLS);
      const batchNumber = Math.floor(offset / MAX_TAVILY_EXTRACT_URLS) + 1;
      console.info('[discovery][ingestion] Extract batch started.', { batchNumber, batchTotal, resultCount: batch.length });
      const pages = [];
      for (const result of batch) {
        const queryGroups = groupsForResult(result);
        runMetrics.recordExtractionAttempt(queryGroups);
        runMetrics.recordApiRequests();
        try {
          console.info('[discovery][ingestion] Source page fetch started.', {
            resultId: result.id,
            sourceHost: sourceHost(result.result_url),
            batchNumber,
            batchTotal,
          });
          const page = await extractPageContent(result.result_url);
          pages.push({ result, page });
          console.info('[discovery][ingestion] Source page fetch completed.', {
            resultId: result.id,
            sourceHost: sourceHost(result.result_url),
            batchNumber,
            textCharacters: page.text.length,
          });
        } catch (error) {
          const attempts = (result.ingestion_attempts || 0) + 1;
          const retryable = error instanceof ContentExtractionError
            && DISCOVERY_RETRYABLE_SOURCE_ERROR_CODES.includes(error.code)
            && attempts < 6;
          await result.update({
            ingestion_status: retryable ? 'failed' : 'ignored',
            ingestion_attempts: attempts,
            last_ingestion_error_code: error?.code || 'SOURCE_FETCH_FAILED',
            last_ingestion_attempt_at: at,
            next_ingestion_at: retryable ? nextAttempt(attempts, at) : null,
          });
          if (retryable) runMetrics.recordProviderFailure();
          else runMetrics.recordRejectedResult(1, queryGroups);
          runMetrics.recordFailedRequest();
          runMetrics.recordQueryProviderFailure(queryGroups);
          console.warn('[discovery][ingestion] Source page could not be fetched.', {
            resultId: result.id,
            code: error?.code || 'SOURCE_FETCH_FAILED',
            retryable,
            attempts,
          });
        }
      }
      if (pages.length === 0) {
        console.info('[discovery][ingestion] Extract batch skipped because no source pages were available.', { batchNumber, batchTotal });
        continue;
      }
      const estimate = extractionSettings.tavilyExtractDepth === 'advanced' ? 2 : 1;
      const allowed = await reserveExtractBudget({ credits: estimate, now: at, config });
      if (!allowed) {
        console.warn('[discovery][ingestion] Extract batch stopped because the monthly budget is exhausted.', { batchNumber, requests, resultsProcessed, jobsSaved, failures });
        return {
          status: 'partial',
          code: 'TAVILY_EXTRACT_BUDGET_EXHAUSTED',
          requests,
          resultsProcessed,
          jobsSaved,
          failures,
          metrics: runMetrics.snapshot(now()),
        };
      }
      for (const { result } of pages) await result.update({ ingestion_status: 'running', ingestion_attempts: (result.ingestion_attempts || 0) + 1, last_ingestion_attempt_at: at });

      let extracted;
      try {
        runMetrics.recordApiRequests();
        console.info('[discovery][ingestion] Tavily extract request started.', {
          batchNumber,
          requestedPages: pages.length,
          depth: extractionSettings.tavilyExtractDepth,
        });
        extracted = await extractProvider.extract(pages.map(({ page }) => page.canonicalUrl), { depth: extractionSettings.tavilyExtractDepth });
        requests += 1;
        const charged = extracted.results.length > 0
          ? Math.max(extracted.credits || 0, estimate)
          : (Number.isSafeInteger(extracted.credits) ? extracted.credits : estimate);
        await settleExtractBudget({ credits: charged, reservedCredits: estimate, now: at });
        runMetrics.recordCreditsConsumed(charged);
        console.info('[discovery][ingestion] Extract batch response received.', {
          batchNumber,
          requestedPages: pages.length,
          returnedPages: extracted.results.length,
          creditsCharged: charged,
        });
      } catch (error) {
        const retryable = error?.retryable === true;
        await settleExtractBudget({ credits: retryable ? estimate : 0, reservedCredits: estimate, now: at });
        runMetrics.recordProviderFailure();
        runMetrics.recordFailedRequest();
        for (const { result } of pages) runMetrics.recordQueryProviderFailure(groupsForResult(result));
        if (retryable) runMetrics.recordCreditsConsumed(estimate);
        failures += 1;
        for (const { result } of pages) {
          const attempts = result.ingestion_attempts || 1;
          const retryThisResult = retryable && attempts < 6;
          await result.update({
            ingestion_status: retryThisResult ? 'failed' : 'ignored',
            last_ingestion_error_code: error?.code || 'TAVILY_EXTRACT_FAILED',
            next_ingestion_at: retryThisResult ? nextAttempt(attempts, at) : null,
          });
        }
        console.error('[discovery][ingestion] Extract batch failed.', {
          batchNumber,
          code: error?.code || 'TAVILY_EXTRACT_FAILED',
          retryable,
          pages: pages.length,
        });
        if (!retryable) return {
          status: 'partial',
          code: error?.code || 'TAVILY_EXTRACT_FAILED',
          requests,
          resultsProcessed,
          jobsSaved,
          failures,
          metrics: runMetrics.snapshot(now()),
        };
        continue;
      }

      const contentByUrl = new Map();
      for (const item of extracted.results) {
        try { contentByUrl.set(normalizeSourceUrl(item.url), item.rawContent); } catch { /* Ignore malformed provider URLs. */ }
      }
      for (const { result, page } of pages) {
        const content = contentByUrl.get(normalizeSourceUrl(page.canonicalUrl));
        if (!content) {
          const attempts = result.ingestion_attempts || 1;
          const retryable = attempts < 6;
          await result.update({
            ingestion_status: retryable ? 'failed' : 'ignored',
            last_ingestion_error_code: 'TAVILY_EXTRACT_NO_CONTENT',
            next_ingestion_at: retryable ? nextAttempt(attempts, at) : null,
          });
          failures += 1;
          runMetrics.recordProviderFailure();
          runMetrics.recordQueryProviderFailure(groupsForResult(result));
          console.warn('[discovery][ingestion] Extract response omitted a requested page.', { resultId: result.id, retryable });
          continue;
        }
        try {
          const saved = await processResult({ ...result, page }, content, loadedProfiles);
          const job = saved?.job || null;
          const queryGroups = groupsForResult(result);
          await result.update({
            ingestion_status: job ? 'succeeded' : 'ignored',
            last_ingestion_error_code: null,
            next_ingestion_at: null,
            ingested_at: job ? at : null,
            canonical_job_id: job?.id || null,
          });
          resultsProcessed += 1;
          runMetrics.recordPageProcessed();
          if (saved) {
            runMetrics.recordExtractionSuccess(queryGroups);
            if (saved.created) jobsSaved += 1;
            runMetrics.recordOpportunity({
              id: job.id,
              created: saved.created,
              verificationStatus: job.verification_status,
              postedAt: job.posted_at,
              postedAtPrecision: job.posted_at_precision,
              applicationMethod: job.application_method,
              hrEmail: job.hr_email,
              applicationUrl: job.application_url,
              duplicateCandidates: saved.duplicateCandidates,
              evaluatedMatches: saved.matchSummary?.evaluations || [],
            });
            runMetrics.recordQueryOpportunity(queryGroups, {
              id: job.id,
              verificationStatus: job.verification_status,
              postedAt: job.posted_at,
              postedAtPrecision: job.posted_at_precision,
              applicationMethod: job.application_method,
              hrEmail: job.hr_email,
              duplicateCandidates: saved.duplicateCandidates,
              evaluatedMatches: saved.matchSummary?.evaluations || [],
            });
          } else {
            runMetrics.recordRejectedResult(1, queryGroups);
          }
          console.info('[discovery][ingestion] Result processed.', {
            resultId: result.id,
            status: job ? 'succeeded' : 'ignored',
            canonicalJobFound: Boolean(job),
            newJobCreated: Boolean(saved?.created),
          });
        } catch (error) {
          const attempts = result.ingestion_attempts || 1;
          const retryable = error instanceof OpportunityExtractionError && error.retryable && attempts < 6;
          await result.update({
            ingestion_status: retryable ? 'failed' : 'ignored',
            last_ingestion_error_code: typeof error?.code === 'string' ? error.code.slice(0, 64) : 'SEARCH_RESULT_INGESTION_FAILED',
            next_ingestion_at: retryable ? nextAttempt(attempts, at) : null,
          });
          failures += 1;
          if (error instanceof OpportunityExtractionError) {
            if (retryable || ['OPENAI_AUTH_FAILED', 'OPENAI_NOT_CONFIGURED'].includes(error.code)) {
              runMetrics.recordProviderFailure();
              runMetrics.recordQueryProviderFailure(groupsForResult(result));
            } else runMetrics.recordRejectedResult(1, groupsForResult(result));
          }
          console.error('[discovery][ingestion] Result processing failed.', {
            resultId: result.id,
            code: typeof error?.code === 'string' ? error.code.slice(0, 64) : 'SEARCH_RESULT_INGESTION_FAILED',
            retryable,
            attempts,
          });
        }
      }
    }
    await resultModel.destroy({
      where: {
        first_seen_at: { [Op.lt]: retentionCutoff },
      },
    });
    const finishedAt = now();
    const result = {
      status: failures ? 'partial' : 'succeeded',
      requests,
      resultsProcessed,
      jobsSaved,
      failures,
      metrics: runMetrics.snapshot(finishedAt),
    };
    console.info('[discovery][ingestion] Tavily ingestion completed.', {
      ...result,
      durationMs: finishedAt.getTime() - ingestionStartedAt.getTime(),
    });
    return result;
  }

  return { enabled: config.enabled, processPendingResults };
}

const service = createSearchResultIngestionService();

module.exports = {
  createSearchResultIngestionService,
  jobFromValidatedEmail: jobFromValidatedOpportunity,
  jobFromValidatedOpportunity,
  processPendingResults: service.processPendingResults,
};
