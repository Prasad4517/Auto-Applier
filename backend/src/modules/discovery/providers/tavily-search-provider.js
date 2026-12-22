'use strict';

const {
  SearchProviderError,
  normalizeHttpUrl,
  normalizeTitle,
  providerError,
  readJsonResponse,
  safeHostname,
  timeoutOrNetworkError,
  validateQuery,
} = require('./search-provider-utils');

const TIME_RANGES = new Set(['day', 'week', 'month', 'year']);
const FRESHNESS_TO_TIME_RANGE = Object.freeze({ pd: 'day', pw: 'week', pm: 'month', py: 'year' });

function safeCount(value, fallback, maximum) {
  return Number.isSafeInteger(value) && value >= 1 ? Math.min(value, maximum) : fallback;
}

function normalizeUsage(value) {
  const key = value?.key && typeof value.key === 'object' ? value.key : {};
  const account = value?.account && typeof value.account === 'object' ? value.account : {};
  const integerOrNull = (item) => Number.isSafeInteger(item) && item >= 0 ? item : null;
  return {
    keyUsage: integerOrNull(key.usage),
    keyLimit: integerOrNull(key.limit),
    accountPlanUsage: integerOrNull(account.plan_usage),
    accountPlanLimit: integerOrNull(account.plan_limit),
    accountPaygoUsage: integerOrNull(account.paygo_usage),
    accountPaygoLimit: integerOrNull(account.paygo_limit),
    currentPlan: typeof account.current_plan === 'string' ? account.current_plan.slice(0, 80) : null,
  };
}

function normalizeResponse(response) {
  const results = Array.isArray(response?.results) ? response.results : [];
  const normalized = results.flatMap((item, index) => {
    const url = normalizeHttpUrl(item?.url);
    const title = normalizeTitle(item?.title);
    if (!url || !title) return [];
    let publishedAt = null;
    if (typeof item?.published_date === 'string') {
      const parsed = new Date(item.published_date);
      if (!Number.isNaN(parsed.getTime())) publishedAt = parsed.toISOString();
    }
    let score = null;
    if (typeof item?.score === 'number' && Number.isFinite(item.score)) {
      score = Math.max(0, Math.min(1, item.score));
    }
    return [{
      url,
      title,
      sourceHost: new URL(url).hostname.toLowerCase().replace(/^www\./, ''),
      publishedAt,
      score,
      rank: index + 1,
    }];
  });
  const credits = Number.isSafeInteger(response?.usage?.credits) && response.usage.credits >= 0
    ? response.usage.credits
    : null;
  return {
    results: normalized,
    usage: { credits, requests: 1, source: credits === null ? 'missing_response_usage' : 'provider_response' },
    requestId: typeof response?.request_id === 'string' ? response.request_id.slice(0, 100) : null,
  };
}

function createTavilySearchProvider({ apiKey = '', fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const token = typeof apiKey === 'string' ? apiKey.trim() : '';
  async function request(url, init) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw timeoutOrNetworkError('tavily', error);
    }
    if (!response?.ok) throw providerError('tavily', response);
    return readJsonResponse(response, 'tavily');
  }

  return {
    type: 'tavily',
    configured: Boolean(token),
    canPersistMetadata: true,
    async search(query, options = {}) {
      const safeQuery = validateQuery(query);
      if (!token) throw new SearchProviderError('tavily', 'TAVILY_NOT_CONFIGURED', 503, false);
      const depth = options.searchDepth === 'advanced' ? 'advanced' : 'basic';
      const maximum = safeCount(options.maxResults, 10, 20);
      const maxAgeHours = safeCount(options.maxAgeHours, 48, 720);
      const domains = Array.isArray(options.includeDomains)
        ? [...new Set(options.includeDomains.map(safeHostname).filter(Boolean))].slice(0, 50)
        : [];
      const excludedDomains = Array.isArray(options.excludeDomains)
        ? [...new Set(options.excludeDomains.map(safeHostname).filter(Boolean))].slice(0, 50)
        : [];
      const timeRange = TIME_RANGES.has(options.timeRange)
        ? options.timeRange
        : FRESHNESS_TO_TIME_RANGE[options.freshness] || null;
      const body = {
        query: safeQuery,
        search_depth: depth,
        max_results: maximum,
        max_age_hours: maxAgeHours,
        include_published_date: true,
        include_answer: false,
        include_raw_content: false,
        include_usage: true,
        safe_search: true,
      };
      if (timeRange) body.time_range = timeRange;
      if (domains.length) {
        body.include_domains = domains;
        body.include_domains_mode = 'restrict';
      }
      if (excludedDomains.length) body.exclude_domains = excludedDomains;
      const payload = await request('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return normalizeResponse(payload);
    },
    async getUsage() {
      if (!token) throw new SearchProviderError('tavily', 'TAVILY_NOT_CONFIGURED', 503, false);
      return normalizeUsage(await request('https://api.tavily.com/usage', {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      }));
    },
    async healthCheck() {
      if (!token) return { configured: false, healthy: false };
      try {
        const usage = await this.getUsage();
        return { configured: true, healthy: true, usageAvailable: true, plan: usage.currentPlan };
      } catch (error) {
        return { configured: true, healthy: false, code: error.code || 'TAVILY_HEALTH_CHECK_FAILED' };
      }
    },
    normalizeResponse,
  };
}

module.exports = { createTavilySearchProvider, normalizeResponse, normalizeUsage };
