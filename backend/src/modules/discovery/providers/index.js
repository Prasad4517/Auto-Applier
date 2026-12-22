'use strict';

const { createAshbyProvider } = require('./ashby-provider');
const { createGreenhouseProvider } = require('./greenhouse-provider');
const { createLeverProvider } = require('./lever-provider');

function createProviderRegistry(options = {}) {
  const providers = [
    createGreenhouseProvider(options),
    createLeverProvider(options),
    createAshbyProvider(options),
  ];
  return new Map(providers.map((provider) => [provider.type, provider]));
}

module.exports = { createProviderRegistry };
