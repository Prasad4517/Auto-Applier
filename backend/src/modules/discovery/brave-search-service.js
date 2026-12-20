'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');

class DiscoveryProviderError extends Error {
  constructor(code, status, retryable = false) {
    super('The web search provider request failed.');
    this.name = 'DiscoveryProviderError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

async function searchWeb(query, { offset = 0, freshness = 'pw', reserveRequest } = {}) {
  if (!settings.braveSearchApiKey) {
    throw new AppError(503, 'BRAVE_NOT_CONFIGURED', 'Add BRAVE_SEARCH_API_KEY to backend/.env to enable web discovery.');
  }
  if (typeof query !== 'string' || query.trim().length < 3 || query.length > 400) {
    throw new AppError(400, 'INVALID_SEARCH_QUERY', 'The generated search query is invalid.');
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 9) {
    throw new AppError(400, 'INVALID_SEARCH_OFFSET', 'The requested result page is invalid.');
  }

  if (reserveRequest) await reserveRequest();
  const url = new URL(settings.searchUrl);
  url.searchParams.set('q', query);
  url.searchParams.set('country', 'IN');
  url.searchParams.set('search_lang', 'en');
  url.searchParams.set('ui_lang', 'en-IN');
  url.searchParams.set('count', String(settings.resultsPerPage));
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('freshness', freshness);
  url.searchParams.set('safesearch', 'moderate');
  url.searchParams.set('text_decorations', 'false');

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': settings.braveSearchApiKey,
      },
      signal: AbortSignal.timeout(settings.requestTimeoutMs),
    });
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new DiscoveryProviderError(timeout ? 'BRAVE_TIMEOUT' : 'BRAVE_NETWORK_ERROR', 503, true);
  }

  if (!response.ok) {
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    let code = 'BRAVE_REQUEST_REJECTED';
    if (response.status === 401 || response.status === 403) code = 'BRAVE_AUTH_FAILED';
    else if (response.status === 402) code = 'BRAVE_CREDIT_EXHAUSTED';
    else if (response.status === 429) code = 'BRAVE_RATE_LIMITED';
    else if (response.status >= 500) code = 'BRAVE_UNAVAILABLE';
    throw new DiscoveryProviderError(code, response.status, retryable);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new DiscoveryProviderError('BRAVE_INVALID_RESPONSE', 502, true);
  }
  const results = Array.isArray(payload.web?.results)
    ? payload.web.results.flatMap((result) => {
      if (typeof result?.url !== 'string' || typeof result?.title !== 'string') return [];
      return [{
        url: result.url,
        title: result.title.slice(0, 500),
        description: typeof result.description === 'string' ? result.description.slice(0, 2000) : '',
      }];
    })
    : [];

  return {
    results,
    moreResultsAvailable: payload.query?.more_results_available === true,
  };
}

module.exports = { DiscoveryProviderError, searchWeb };
