'use strict';

const models = require('../../models');
const applicationSettings = require('../../config/application-settings');
const googleMailSettings = require('../../config/google-mail-settings');
const { createGoogleOAuthProvider } = require('../mailbox/google-oauth-provider');
const { createApplicationService } = require('./application-service');

const applicationService = createApplicationService({
  settings: applicationSettings,
  googleMailSettings,
  models,
  googleProvider: createGoogleOAuthProvider({ settings: googleMailSettings }),
});

module.exports = applicationService;
