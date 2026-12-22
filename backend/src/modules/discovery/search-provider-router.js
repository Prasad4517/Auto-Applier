'use strict';

const { SearchProviderError } = require('./providers/search-provider-utils');

function createSearchProviderRouter(providers) {
  const providerMap = providers instanceof Map ? providers : new Map(Object.entries(providers || {}));
  for (const name of ['tavily', 'brave']) {
    const provider = providerMap.get(name);
    if (!provider || typeof provider.search !== 'function' || typeof provider.getUsage !== 'function'
        || typeof provider.healthCheck !== 'function' || typeof provider.normalizeResponse !== 'function') {
      throw new TypeError(`Search provider "${name}" does not implement the required interface.`);
    }
  }

  return {
    get(name) {
      const provider = providerMap.get(name);
      if (!provider) throw new SearchProviderError('router', 'DISCOVERY_PROVIDER_UNAVAILABLE', 503, false);
      return provider;
    },
    async search(providerName, query, options = {}) {
      const provider = this.get(providerName);
      const output = await provider.search(query, options);
      if (!output || !Array.isArray(output.results) || !output.usage || typeof output.usage !== 'object') {
        throw new SearchProviderError(providerName, `${providerName.toUpperCase()}_INVALID_RESPONSE`, 502, true);
      }
      return { ...output, provider: providerName, canPersistMetadata: provider.canPersistMetadata === true };
    },
    async healthCheck(providerName) {
      return this.get(providerName).healthCheck();
    },
  };
}

module.exports = { createSearchProviderRouter };
