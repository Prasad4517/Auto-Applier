'use strict';

const IDENTIFIER_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/i;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

class DiscoveryProviderError extends Error {
  constructor(provider, code, retryable = false) {
    super(`${provider} job feed request failed.`);
    this.name = 'DiscoveryProviderError';
    this.provider = provider;
    this.code = code;
    this.retryable = retryable;
  }
}

function assertBoardIdentifier(value, provider) {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw new DiscoveryProviderError(provider, 'SOURCE_IDENTIFIER_INVALID');
  }
  return value;
}

async function fetchJson(url, { provider, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'Auto-Applier-Discovery/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new DiscoveryProviderError(provider, timeout ? 'SOURCE_TIMEOUT' : 'SOURCE_NETWORK_ERROR', true);
  }

  if (!response?.ok) {
    const status = Number(response?.status) || 0;
    const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
    throw new DiscoveryProviderError(provider, retryable ? 'SOURCE_TEMPORARILY_UNAVAILABLE' : 'SOURCE_REQUEST_REJECTED', retryable);
  }

  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new DiscoveryProviderError(provider, 'SOURCE_RESPONSE_TOO_LARGE');
  }

  let body;
  try {
    body = await response.text();
  } catch {
    throw new DiscoveryProviderError(provider, 'SOURCE_INVALID_RESPONSE', true);
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new DiscoveryProviderError(provider, 'SOURCE_RESPONSE_TOO_LARGE');
  }

  try {
    return JSON.parse(body);
  } catch {
    throw new DiscoveryProviderError(provider, 'SOURCE_INVALID_RESPONSE', true);
  }
}

function safeHttpUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function parsePublishedAt(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return { date: null, precision: 'unknown' };
  const input = typeof value === 'string' ? value.trim() : value;
  if (input === '') return { date: null, precision: 'unknown' };
  const dateOnly = typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input);
  const numeric = typeof input === 'number'
    ? input
    : (typeof input === 'string' && /^\d{10,13}$/.test(input) ? Number(input) : null);
  const timestamp = numeric === null ? null : (Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric);
  const parsed = timestamp === null ? new Date(input) : new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return { date: null, precision: 'unknown' };
  if (dateOnly && parsed.toISOString().slice(0, 10) !== input) return { date: null, precision: 'unknown' };
  return { date: parsed, precision: dateOnly ? 'day' : 'timestamp' };
}

module.exports = {
  DiscoveryProviderError,
  assertBoardIdentifier,
  fetchJson,
  parsePublishedAt,
  safeHttpUrl,
};
