'use strict';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

class SearchProviderError extends Error {
  constructor(provider, code, status = 503, retryable = false) {
    super(`${provider} search request failed.`);
    this.name = 'SearchProviderError';
    this.provider = provider;
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function validateQuery(query) {
  if (typeof query !== 'string' || query.trim().length < 3 || query.length > 400) {
    throw new SearchProviderError('search', 'INVALID_SEARCH_QUERY', 400, false);
  }
  return query.trim();
}

function normalizeHttpUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || ['fbclid', 'gclid', 'msclkid', 'dclid'].includes(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeTitle(value) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500)
    : '';
}

async function readJsonResponse(response, provider) {
  let body;
  try {
    body = await response.text();
  } catch {
    throw new SearchProviderError(provider, `${provider.toUpperCase()}_INVALID_RESPONSE`, 502, true);
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new SearchProviderError(provider, `${provider.toUpperCase()}_RESPONSE_TOO_LARGE`, 502, false);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new SearchProviderError(provider, `${provider.toUpperCase()}_INVALID_RESPONSE`, 502, true);
  }
}

function providerError(provider, response) {
  const status = Number(response?.status) || 502;
  const prefix = provider.toUpperCase();
  if (status === 401 || status === 403) return new SearchProviderError(provider, `${prefix}_AUTH_FAILED`, status, false);
  if (status === 402 || status === 432 || status === 433 || status === 434) {
    return new SearchProviderError(provider, `${prefix}_CREDIT_LIMIT_REACHED`, status, false);
  }
  if (status === 429) return new SearchProviderError(provider, `${prefix}_RATE_LIMITED`, status, true);
  if (status === 408 || status >= 500) return new SearchProviderError(provider, `${prefix}_UNAVAILABLE`, status, true);
  return new SearchProviderError(provider, `${prefix}_REQUEST_REJECTED`, status, false);
}

function timeoutOrNetworkError(provider, error) {
  const prefix = provider.toUpperCase();
  const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
  return new SearchProviderError(provider, timedOut ? `${prefix}_TIMEOUT` : `${prefix}_NETWORK_ERROR`, 503, true);
}

function safeHostname(value) {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const pattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return pattern.test(host) ? host : null;
}

module.exports = {
  SearchProviderError,
  normalizeHttpUrl,
  normalizeTitle,
  providerError,
  readJsonResponse,
  safeHostname,
  timeoutOrNetworkError,
  validateQuery,
};
