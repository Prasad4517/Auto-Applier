'use strict';

const { DiscoveryProviderError } = require('./provider-utils');

const JOOBLE_HOSTS = Object.freeze({
  US: 'jooble.org',
  IN: 'in.jooble.org',
  GB: 'uk.jooble.org',
  DE: 'de.jooble.org',
  CA: 'ca.jooble.org',
  AU: 'au.jooble.org',
});
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function utcDate(now) {
  return now.toISOString().slice(0, 10);
}

function readDailyUsage(checkpoint, today) {
  try {
    const state = JSON.parse(checkpoint?.cursor || '{}');
    if (state.date === today && Number.isSafeInteger(state.joobleRequests)) return state.joobleRequests;
  } catch { /* Checkpoint format may be an older cursor. */ }
  return 0;
}

function createJoobleProvider({ apiKey = '', apiKeys = {}, fetchImpl = fetch, timeoutMs = 15000, dailyLimit = 100, now = () => new Date() } = {}) {
  const defaultToken = typeof apiKey === 'string' ? apiKey.trim() : '';
  return {
    type: 'jooble',
    async fetchJobs(source, { checkpoint = source?.checkpoint, requestLimit = source?.request_limit_per_run || 1 } = {}) {
      const config = source?.source_config || {};
      const countryCode = String(config.country_code || '').toUpperCase();
      const host = JOOBLE_HOSTS[countryCode];
      const token = typeof apiKeys[countryCode] === 'string' ? apiKeys[countryCode].trim() : defaultToken;
      if (!token) throw new DiscoveryProviderError('jooble', 'JOOBLE_NOT_CONFIGURED');
      const keywords = typeof config.keywords === 'string' ? config.keywords.trim().slice(0, 250) : '';
      const location = typeof config.location === 'string' ? config.location.trim().slice(0, 100) : '';
      if (!host || !keywords || !location) throw new DiscoveryProviderError('jooble', 'SOURCE_CONFIG_INVALID');
      const timestamp = now();
      const date = utcDate(timestamp);
      const requestsToday = readDailyUsage(checkpoint, date);
      if (requestsToday >= dailyLimit) {
        throw new DiscoveryProviderError('jooble', 'JOOBLE_DAILY_LIMIT_REACHED');
      }
      if (requestLimit < 1) throw new DiscoveryProviderError('jooble', 'SOURCE_REQUEST_LIMIT_REACHED');
      if (checkpoint?.update) {
        await checkpoint.update({ cursor: JSON.stringify({ date, joobleRequests: requestsToday + 1 }), updated_at: timestamp });
      }
      let response;
      try {
        response = await fetchImpl(`https://${host}/api/${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ keywords, location, page: '1', ResultOnPage: String(Math.min(source.result_limit_per_run || 100, 100)), companysearch: 'false' }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new DiscoveryProviderError('jooble', error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'SOURCE_TIMEOUT' : 'SOURCE_NETWORK_ERROR', true);
      }
      if (!response?.ok) {
        const status = Number(response.status) || 0;
        const retryable = status === 408 || status === 429 || status >= 500;
        throw new DiscoveryProviderError('jooble', status === 429 ? 'JOOBLE_DAILY_LIMIT_REACHED' : retryable ? 'SOURCE_TEMPORARILY_UNAVAILABLE' : 'SOURCE_REQUEST_REJECTED', retryable);
      }
      const length = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new DiscoveryProviderError('jooble', 'SOURCE_RESPONSE_TOO_LARGE');
      let payload;
      try {
        const body = await response.text();
        if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('too_large');
        payload = JSON.parse(body);
      } catch {
        throw new DiscoveryProviderError('jooble', 'SOURCE_INVALID_RESPONSE', true);
      }
      if (!Array.isArray(payload?.jobs)) throw new DiscoveryProviderError('jooble', 'SOURCE_INVALID_RESPONSE', true);
      return { jobs: payload.jobs.slice(0, source.result_limit_per_run || 100), apiRequests: 1 };
    },
  };
}

module.exports = { JOOBLE_HOSTS, createJoobleProvider };
