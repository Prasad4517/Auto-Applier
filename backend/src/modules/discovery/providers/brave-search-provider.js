'use strict';

const {
  SearchProviderError,
  normalizeHttpUrl,
  normalizeTitle,
  providerError,
  readJsonResponse,
  timeoutOrNetworkError,
  validateQuery,
} = require('./search-provider-utils');

const FRESHNESS_VALUES = new Set(['pd', 'pw', 'pm', 'py']);

function normalizeResponse(response) {
  const values = response?.web?.results;
  if (!Array.isArray(values)) throw new SearchProviderError('brave', 'BRAVE_INVALID_RESPONSE', 502, true);
  const results = values.flatMap((item) => {
    const url = normalizeHttpUrl(item?.url);
    const title = normalizeTitle(item?.title);
    if (!url || !title) return [];
    return [{
      url,
      title,
      sourceHost: new URL(url).hostname.toLowerCase().replace(/^www\./, ''),
      snippet: typeof item.description === 'string'
        ? item.description.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200)
        : '',
    }];
  });
  return {
    results,
    usage: { requests: 1, credits: null, source: 'brave_dashboard_only' },
    moreResultsAvailable: response?.query?.more_results_available === true,
  };
}

function createBraveSearchProvider({ apiKey = '', fetchImpl = fetch, timeoutMs = 15000, searchUrl = 'https://api.search.brave.com/res/v1/web/search' } = {}) {
  const token = typeof apiKey === 'string' ? apiKey.trim() : '';

  return {
    type: 'brave',
    configured: Boolean(token),
    canPersistMetadata: false,
    async search(query, options = {}) {
      const safeQuery = validateQuery(query);
      if (!token) throw new SearchProviderError('brave', 'BRAVE_NOT_CONFIGURED', 503, false);
      const url = new URL(searchUrl);
      url.searchParams.set('q', safeQuery);
      url.searchParams.set('country', 'IN');
      url.searchParams.set('search_lang', 'en');
      url.searchParams.set('ui_lang', 'en-IN');
      url.searchParams.set('count', String(Number.isSafeInteger(options.maxResults) ? Math.max(1, Math.min(options.maxResults, 20)) : 10));
      const offset = Number.isSafeInteger(options.offset) && options.offset >= 0 && options.offset <= 9 ? options.offset : 0;
      url.searchParams.set('offset', String(offset));
      url.searchParams.set('freshness', FRESHNESS_VALUES.has(options.freshness) ? options.freshness : 'pw');
      url.searchParams.set('safesearch', 'moderate');
      url.searchParams.set('text_decorations', 'false');
      if (options.reserveRequest) await options.reserveRequest();
      let response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json', 'X-Subscription-Token': token },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw timeoutOrNetworkError('brave', error);
      }
      if (!response?.ok) throw providerError('brave', response);
      return normalizeResponse(await readJsonResponse(response, 'brave'));
    },
    async getUsage() {
      return { supported: false, source: 'dashboard_only' };
    },
    async healthCheck() {
      return { configured: Boolean(token), healthy: Boolean(token), remotelyVerified: false };
    },
    normalizeResponse,
  };
}

module.exports = { createBraveSearchProvider, normalizeResponse };
