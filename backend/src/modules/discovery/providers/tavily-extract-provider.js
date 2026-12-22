'use strict';

const { MAX_TAVILY_EXTRACT_URLS } = require('../../../constants/discovery-constants');
const { DiscoveryProviderError } = require('./provider-utils');

const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function normalizeResponse(payload) {
  const results = (Array.isArray(payload?.results) ? payload.results : []).flatMap((item) => {
    if (typeof item?.url !== 'string' || typeof item?.raw_content !== 'string') return [];
    return [{ url: item.url, rawContent: item.raw_content.slice(0, 100000) }];
  });
  const failed = (Array.isArray(payload?.failed_results) ? payload.failed_results : []).flatMap((item) => (
    typeof item?.url === 'string' ? [{ url: item.url, code: 'TAVILY_EXTRACT_URL_FAILED' }] : []
  ));
  const credits = Number.isSafeInteger(payload?.usage?.credits) && payload.usage.credits >= 0
    ? payload.usage.credits
    : null;
  return { results, failed, credits };
}

function createTavilyExtractProvider({ apiKey = '', fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const token = typeof apiKey === 'string' ? apiKey.trim() : '';

  return {
    configured: Boolean(token),
    async extract(urls, { depth = 'basic' } = {}) {
      if (!token) throw new DiscoveryProviderError('tavily', 'TAVILY_NOT_CONFIGURED');
      const safeUrls = [...new Set((Array.isArray(urls) ? urls : []).filter((url) => typeof url === 'string'))]
        .slice(0, MAX_TAVILY_EXTRACT_URLS);
      if (safeUrls.length === 0) return { results: [], failed: [], credits: 0 };
      let response;
      try {
        response = await fetchImpl(TAVILY_EXTRACT_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ urls: safeUrls, extract_depth: depth === 'advanced' ? 'advanced' : 'basic', format: 'text', include_usage: true }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const retryable = error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'ECONNRESET';
        throw new DiscoveryProviderError('tavily', retryable ? 'TAVILY_EXTRACT_TEMPORARY_FAILURE' : 'TAVILY_EXTRACT_NETWORK_ERROR', retryable);
      }
      if (!response?.ok) {
        const status = Number(response?.status) || 0;
        const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
        throw new DiscoveryProviderError('tavily', retryable ? 'TAVILY_EXTRACT_TEMPORARY_FAILURE' : 'TAVILY_EXTRACT_REJECTED', retryable);
      }
      const length = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) {
        throw new DiscoveryProviderError('tavily', 'TAVILY_EXTRACT_RESPONSE_TOO_LARGE');
      }
      let body;
      try { body = await response.text(); } catch { throw new DiscoveryProviderError('tavily', 'TAVILY_EXTRACT_INVALID_RESPONSE', true); }
      if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new DiscoveryProviderError('tavily', 'TAVILY_EXTRACT_RESPONSE_TOO_LARGE');
      }
      try { return normalizeResponse(JSON.parse(body)); } catch { throw new DiscoveryProviderError('tavily', 'TAVILY_EXTRACT_INVALID_RESPONSE', true); }
    },
  };
}

module.exports = { createTavilyExtractProvider, normalizeResponse };
