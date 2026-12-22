'use strict';

const { assertBoardIdentifier, fetchJson, DiscoveryProviderError } = require('./provider-utils');

function createLeverProvider({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return {
    type: 'lever',
    async fetchJobs(source) {
      const board = assertBoardIdentifier(source.board_identifier, 'lever');
      const url = new URL(`https://api.lever.co/v0/postings/${encodeURIComponent(board)}`);
      url.searchParams.set('mode', 'json');
      const payload = await fetchJson(url, { provider: 'lever', fetchImpl, timeoutMs });
      if (!Array.isArray(payload)) throw new DiscoveryProviderError('lever', 'SOURCE_INVALID_RESPONSE', true);
      return payload;
    },
  };
}

module.exports = { createLeverProvider };
