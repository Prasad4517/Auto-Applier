'use strict';

const { assertBoardIdentifier, fetchJson, DiscoveryProviderError } = require('./provider-utils');

function createAshbyProvider({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return {
    type: 'ashby',
    async fetchJobs(source) {
      const board = assertBoardIdentifier(source.board_identifier, 'ashby');
      const url = new URL(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
      const payload = await fetchJson(url, { provider: 'ashby', fetchImpl, timeoutMs });
      if (!Array.isArray(payload?.jobs)) throw new DiscoveryProviderError('ashby', 'SOURCE_INVALID_RESPONSE', true);
      return payload.jobs.filter((job) => job?.isListed !== false);
    },
  };
}

module.exports = { createAshbyProvider };
