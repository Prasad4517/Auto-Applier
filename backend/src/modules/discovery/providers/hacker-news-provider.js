'use strict';

const { fetchJson, DiscoveryProviderError } = require('./provider-utils');
const { MAX_FEED_ITEMS } = require('../../../constants/discovery-constants');

const HN_API_BASE = 'https://hacker-news.firebaseio.com/v0';

function publishedAtFromUnixSeconds(value) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function createHackerNewsProvider({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return {
    type: 'hacker_news',
    async fetchJobs(source, { requestLimit: configuredLimit = source?.request_limit_per_run } = {}) {
      const storyId = String(source?.board_identifier || '');
      if (!/^\d{1,12}$/.test(storyId)) throw new DiscoveryProviderError('hacker_news', 'SOURCE_IDENTIFIER_INVALID');
      const requestLimit = Math.max(1, Math.min(Number(configuredLimit) || 1, MAX_FEED_ITEMS));
      const resultLimit = Math.max(0, Math.min(Number(source.result_limit_per_run) || requestLimit - 1, requestLimit - 1, MAX_FEED_ITEMS));
      let story;
      try {
        story = await fetchJson(`${HN_API_BASE}/item/${storyId}.json`, { provider: 'hacker_news', fetchImpl, timeoutMs });
      } catch (error) {
        throw new DiscoveryProviderError('hacker_news', error?.code || 'SOURCE_REQUEST_FAILED', error?.retryable === true);
      }
      if (!story || !Array.isArray(story.kids)) throw new DiscoveryProviderError('hacker_news', 'SOURCE_INVALID_RESPONSE');
      const ids = story.kids.slice(0, Math.min(resultLimit, requestLimit - 1));
      const comments = [];
      for (const id of ids) {
        try {
          const item = await fetchJson(`${HN_API_BASE}/item/${encodeURIComponent(id)}.json`, { provider: 'hacker_news', fetchImpl, timeoutMs });
          if (!item || item.deleted || item.dead || typeof item.text !== 'string') continue;
          comments.push({ ...item, publishedAt: publishedAtFromUnixSeconds(item.time), threadTitle: story.title, url: `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}` });
        } catch (error) {
          if (error?.retryable) throw new DiscoveryProviderError('hacker_news', error.code || 'SOURCE_TEMPORARILY_UNAVAILABLE', true);
        }
      }
      return { jobs: comments, apiRequests: Math.min(1 + ids.length, requestLimit) };
    },
  };
}

module.exports = { HN_API_BASE, createHackerNewsProvider, publishedAtFromUnixSeconds };
