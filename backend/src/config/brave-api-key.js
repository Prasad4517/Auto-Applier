'use strict';

const BRAVE_SEARCH_API_KEY_ENV_NAMES = Object.freeze([
  'BRAVE_SEARCH_API_KEY',
  'BRAVE_API_KEY',
  'BRAVE_SEARCH_API',
]);

function resolveBraveSearchApiKey(environment = process.env) {
  for (const name of BRAVE_SEARCH_API_KEY_ENV_NAMES) {
    const value = typeof environment[name] === 'string' ? environment[name].trim() : '';
    if (value) return value;
  }
  return '';
}

module.exports = { BRAVE_SEARCH_API_KEY_ENV_NAMES, resolveBraveSearchApiKey };
