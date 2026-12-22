'use strict';

const { buildSearchQueries } = require('./search-query-generator');
const { queryHash, rankQueries } = require('./query-priority-engine');

function classifySearchResult(result, queryKind) {
  let url;
  try {
    url = new URL(result.url);
  } catch {
    return 'unknown';
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const pathAndTitle = `${url.pathname} ${result.title}`.toLowerCase();
  if (['boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.eu.lever.co', 'jobs.ashbyhq.com'].includes(host)) return 'ats_board';
  if (/\/(?:careers?|jobs?|openings?|positions?|vacancies)(?:\/|$)/i.test(url.pathname)) return 'career_page';
  if (/\b(job|hiring|vacancy|developer|engineer|analyst|walk.in)\b/i.test(pathAndTitle)
      || ['email_job', 'walkin_drive', 'skill', 'experience', 'location', 'graduation_year'].includes(queryKind)) {
    return 'job_posting';
  }
  return 'unknown';
}

function estimatedCredits(providerName, options = {}) {
  if (providerName !== 'tavily') return 0;
  return options.searchDepth === 'advanced' ? 2 : 1;
}

function retryDelayMs(attemptCount, retryable) {
  if (!retryable) return 24 * 60 * 60 * 1000;
  return Math.min(60 * 60 * 1000, 60 * 1000 * (2 ** Math.min(Math.max(attemptCount - 1, 0), 6)));
}

function applyProviderUsageCharge(usage, credits) {
  if (!usage || !Number.isSafeInteger(credits) || credits <= 0) return;
  if (Number.isSafeInteger(usage.keyUsage)) usage.keyUsage += credits;
  if (Number.isSafeInteger(usage.accountPlanUsage)) usage.accountPlanUsage += credits;
}

function createProviderQueryEngine({ router, repository, settings, now = () => new Date() }) {
  if (!router || !repository || !settings) throw new TypeError('Provider query engine dependencies are required.');

  async function run({ provider: providerName = 'tavily', profiles = [], companySources = [], transientResults = false } = {}) {
    if (!['tavily', 'brave'].includes(providerName)) throw new TypeError('Unsupported discovery provider.');
    const provider = router.get(providerName);
    if (!provider || provider.configured === false) {
      console.info('[discovery][provider] Search skipped because the provider is not configured.', { provider: providerName });
      return { status: 'skipped', code: `${providerName.toUpperCase()}_NOT_CONFIGURED`, queriesAttempted: 0, resultsSeen: 0 };
    }
    if (transientResults && providerName !== 'brave') {
      throw new TypeError('Transient previews are reserved for Brave results.');
    }

    const generated = buildSearchQueries(
      profiles,
      settings.maxProviderQueriesPerRun,
      await repository.getRunRotation(providerName),
      companySources,
    );
    if (generated.length === 0) {
      console.info('[discovery][provider] Search skipped because no queries were generated.', { provider: providerName });
      return { status: 'skipped', code: 'NO_SEARCH_QUERIES', queriesAttempted: 0, resultsSeen: 0 };
    }
    const hashes = generated.map((item) => queryHash(item.query));
    const history = await repository.findQueries(providerName, hashes);
    const due = rankQueries(generated, history, {
      now: now(),
      repeatAfterHours: settings.queryRepeatAfterHours,
    }).slice(0, settings.maxProviderQueriesPerRun);
    if (due.length === 0) {
      console.info('[discovery][provider] Search skipped because every query is still on cooldown.', { provider: providerName, queriesGenerated: generated.length });
      return { status: 'skipped', code: 'NO_DUE_QUERIES', queriesAttempted: 0, resultsSeen: 0 };
    }

    let providerUsage = null;
    if (providerName === 'tavily') {
      providerUsage = await repository.getFreshProviderUsage(providerName, () => provider.getUsage(), now());
    }
    let queriesAttempted = 0;
    let resultsSeen = 0;
    let resultsSaved = 0;
    let failures = 0;
    let stopCode = null;
    const transient = [];
    const startedAt = Date.now();
    console.info('[discovery][provider] Search started.', {
      provider: providerName,
      queriesGenerated: generated.length,
      queriesDue: due.length,
      transientResults,
    });

    for (let queryIndex = 0; queryIndex < due.length; queryIndex += 1) {
      const query = due[queryIndex];
      console.info('[discovery][provider] Query started.', { provider: providerName, queryNumber: queryIndex + 1, queryTotal: due.length, queryKind: query.kind });
      const estimate = estimatedCredits(providerName, { searchDepth: settings.tavilySearchDepth });
      const reservation = await repository.beginQuery({
        provider: providerName,
        query,
        estimatedCredits: estimate,
        providerUsage,
        budget: {
          monthlyRequestLimit: providerName === 'tavily'
            ? settings.tavilyMonthlyRequestLimit
            : settings.braveTransientMonthlyRequestLimit,
          monthlyCreditLimit: providerName === 'tavily' ? settings.tavilyMonthlyCreditLimit : 0,
          safetyReserve: providerName === 'tavily' ? settings.tavilyCreditSafetyReserve : 0,
          repeatAfterHours: settings.queryRepeatAfterHours,
        },
        at: now(),
      });
      if (!reservation.allowed) {
        stopCode = reservation.code;
        console.warn('[discovery][provider] Search stopped by budget or query cooldown.', { provider: providerName, queryNumber: queryIndex + 1, code: reservation.code });
        break;
      }

      let response;
      try {
        console.info('[discovery][provider] Provider request started.', {
          provider: providerName,
          queryNumber: queryIndex + 1,
          queryTotal: due.length,
        });
        response = await router.search(providerName, query.query, {
          searchDepth: settings.tavilySearchDepth,
          maxResults: settings.tavilyResultsPerQuery,
          maxAgeHours: settings.tavilyMaxAgeHours,
          freshness: 'pw',
        });
      } catch (error) {
        failures += 1;
        const ambiguous = error?.retryable === true;
        if (providerName === 'tavily' && ambiguous) applyProviderUsageCharge(providerUsage, estimate);
        await repository.failQuery({
          provider: providerName,
          query,
          code: typeof error?.code === 'string' ? error.code : 'SEARCH_PROVIDER_FAILED',
          credits: ambiguous ? estimate : 0,
          retryAfter: new Date(now().getTime() + retryDelayMs(reservation.attemptCount, ambiguous)),
          at: now(),
        });
        console.error('[discovery][provider] Query failed.', {
          provider: providerName,
          queryNumber: queryIndex + 1,
          code: typeof error?.code === 'string' ? error.code : 'SEARCH_PROVIDER_FAILED',
          retryable: ambiguous,
        });
        if (!ambiguous) {
          stopCode = typeof error?.code === 'string' ? error.code : 'SEARCH_PROVIDER_FAILED';
          break;
        }
        continue;
      }

      queriesAttempted += 1;
      resultsSeen += response.results.length;
      const responseCredits = response.usage?.credits;
      const chargedCredits = Number.isSafeInteger(responseCredits) && responseCredits >= 0 ? responseCredits : estimate;
      if (providerName === 'tavily') applyProviderUsageCharge(providerUsage, chargedCredits);
      if (chargedCredits > estimate && providerName === 'tavily') {
        console.warn('[discovery] Tavily reported more credits than the preflight estimate; actual credits were recorded for remaining budget checks.');
      }
      try {
        await repository.finishQuery({
          provider: providerName,
          query,
          resultCount: providerName === 'tavily' ? response.results.length : 0,
          credits: chargedCredits,
          at: now(),
        });
      } catch (error) {
        failures += 1;
        stopCode = 'SEARCH_USAGE_COMMIT_FAILED';
        await repository.failQuery({
          provider: providerName,
          query,
          code: stopCode,
          credits: estimate,
          retryAfter: new Date(now().getTime() + retryDelayMs(reservation.attemptCount, true)),
          at: now(),
        }).catch(() => {});
        console.error('[discovery] Search usage could not be committed:', providerName, stopCode);
        break;
      }

      const savedBeforeQuery = resultsSaved;
      try {
        if (providerName === 'tavily' && response.canPersistMetadata) {
          for (const result of response.results) {
            const saved = await repository.saveTavilyResult({
              result,
              queryHash: query.queryHash,
              queryKind: query.kind,
              at: now(),
            });
            if (saved) resultsSaved += 1;
          }
        } else if (transientResults) {
          transient.push(...response.results);
        }
        if (response.usage?.credits === null && providerName === 'tavily') {
          console.warn('[discovery] Tavily response omitted credit usage; the configured search-depth estimate was charged.');
        }
      } catch (error) {
        failures += 1;
        stopCode = 'SEARCH_RESULT_SAVE_FAILED';
        await repository.failQuery({
          provider: providerName,
          query,
          code: stopCode,
          credits: 0,
          retryAfter: new Date(now().getTime() + retryDelayMs(reservation.attemptCount, true)),
          at: now(),
        }).catch(() => {});
        console.error('[discovery] Search result metadata could not be saved:', providerName, stopCode);
        break;
      }
      console.info('[discovery][provider] Query completed.', {
        provider: providerName,
        queryNumber: queryIndex + 1,
        resultsSeen: response.results.length,
        resultsSaved: resultsSaved - savedBeforeQuery,
        creditsCharged: chargedCredits,
      });
    }

    const status = failures && (queriesAttempted || resultsSeen)
      ? 'partial'
      : (failures ? 'failed' : (stopCode && queriesAttempted === 0 ? 'skipped' : (stopCode ? 'partial' : 'succeeded')));
    const result = {
      status,
      provider: providerName,
      queriesPlanned: generated.length,
      queriesSelected: due.length,
      queriesAttempted,
      resultsSeen,
      resultsSaved,
      failures,
      stopCode,
      transientResults: transientResults ? transient : undefined,
    };
    console.info('[discovery][provider] Search completed.', {
      provider: providerName,
      status,
      queriesAttempted,
      resultsSeen,
      resultsSaved,
      failures,
      stopCode,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  return { run };
}

module.exports = { applyProviderUsageCharge, classifySearchResult, createProviderQueryEngine, estimatedCredits };
