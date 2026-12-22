'use strict';

const { createAshbyProvider } = require('./ashby-provider');
const { createGreenhouseProvider } = require('./greenhouse-provider');
const { createLeverProvider } = require('./lever-provider');
const { createRssProvider } = require('./rss-provider');
const { createJoobleProvider } = require('./jooble-provider');
const { createHackerNewsProvider } = require('./hacker-news-provider');
const settings = require('../../../config/discovery-settings');

function createProviderRegistry(options = {}) {
  const providers = [
    createGreenhouseProvider(options),
    createLeverProvider(options),
    createAshbyProvider(options),
    createRssProvider(options),
    createJoobleProvider({ ...options, apiKey: options.joobleApiKey ?? '', apiKeys: options.joobleApiKeys ?? settings.joobleApiKeys }),
    createHackerNewsProvider(options),
  ];
  return new Map(providers.map((provider) => [provider.type, provider]));
}

module.exports = { createProviderRegistry };
