'use strict';

const TAVILY_SEARCH_API_KEY_ENV_NAMES = Object.freeze([
  'TAVILY_API_KEY',
  'TVLY_SEARCH_API_KEY',
]);

function resolveTavilySearchApiKey(environment = process.env) {
  for (const name of TAVILY_SEARCH_API_KEY_ENV_NAMES) {
    const value = typeof environment[name] === 'string' ? environment[name].trim() : '';
    if (value) return value;
  }
  return '';
}

module.exports = { TAVILY_SEARCH_API_KEY_ENV_NAMES, resolveTavilySearchApiKey };
