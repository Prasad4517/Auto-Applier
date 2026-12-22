'use strict';

const { assertBoardIdentifier, fetchJson, DiscoveryProviderError } = require('./provider-utils');

function createLeverProvider({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return {
    type: 'lever',
    async fetchJobs(source) {
      const board = assertBoardIdentifier(source.board_identifier, 'lever');
      let apiHost = 'api.lever.co';
      try {
        if (new URL(source.base_url).hostname.toLowerCase() === 'jobs.eu.lever.co') apiHost = 'api.eu.lever.co';
      } catch {
        apiHost = 'api.lever.co';
      }
      const url = new URL(`https://${apiHost}/v0/postings/${encodeURIComponent(board)}`);
      url.searchParams.set('mode', 'json');
      const payload = await fetchJson(url, { provider: 'lever', fetchImpl, timeoutMs });
      if (!Array.isArray(payload)) throw new DiscoveryProviderError('lever', 'SOURCE_INVALID_RESPONSE', true);
      return payload;
    },
  };
}

module.exports = { createLeverProvider };
