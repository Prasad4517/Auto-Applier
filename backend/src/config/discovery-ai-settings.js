'use strict';

require('./database-settings');

module.exports = Object.freeze({
  openAiApiKey: process.env.OPENAI_API_KEY || '',
  openAiModel: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
});
