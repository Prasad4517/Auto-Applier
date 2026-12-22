'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const { createBraveSearchProvider } = require('./providers/brave-search-provider');
const { SearchProviderError } = require('./providers/search-provider-utils');

const defaultProvider = createBraveSearchProvider({
  apiKey: settings.braveSearchApiKey,
  timeoutMs: settings.requestTimeoutMs,
  searchUrl: settings.searchUrl,
});

async function searchWeb(query, { offset = 0, freshness = 'pw', reserveRequest } = {}) {
  if (!settings.braveSearchApiKey) {
    throw new AppError(503, 'BRAVE_NOT_CONFIGURED', 'Add BRAVE_SEARCH_API_KEY to backend/.env to enable web discovery.');
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 9) {
    throw new AppError(400, 'INVALID_SEARCH_OFFSET', 'The requested result page is invalid.');
  }
  try {
    const result = await defaultProvider.search(query, {
      offset,
      freshness,
      maxResults: settings.resultsPerPage,
      reserveRequest,
    });
    return {
      results: result.results.map(({ url, title, snippet }) => ({ url, title, description: snippet })),
      moreResultsAvailable: result.moreResultsAvailable,
    };
  } catch (error) {
    if (error instanceof SearchProviderError && error.provider === 'brave') {
      throw new DiscoveryProviderError(error.code, error.status, error.retryable);
    }
    throw error;
  }
}

class DiscoveryProviderError extends Error {
  constructor(code, status, retryable = false) {
    super('The web search provider request failed.');
    this.name = 'DiscoveryProviderError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

module.exports = { DiscoveryProviderError, searchWeb };
