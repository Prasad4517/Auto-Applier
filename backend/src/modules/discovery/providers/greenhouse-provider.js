'use strict';

const { assertBoardIdentifier, fetchJson, DiscoveryProviderError } = require('./provider-utils');

function createGreenhouseProvider({ fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  return {
    type: 'greenhouse',
    async fetchJobs(source) {
      const board = assertBoardIdentifier(source.board_identifier, 'greenhouse');
      const url = new URL(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
      url.searchParams.set('content', 'true');
      const payload = await fetchJson(url, { provider: 'greenhouse', fetchImpl, timeoutMs });
      if (!Array.isArray(payload?.jobs)) {
        throw new DiscoveryProviderError('greenhouse', 'SOURCE_INVALID_RESPONSE', true);
      }
      return payload.jobs;
    },
  };
}

module.exports = { createGreenhouseProvider };
