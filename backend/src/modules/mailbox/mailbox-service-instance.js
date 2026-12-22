'use strict';

const models = require('../../models');
const settings = require('../../config/google-mail-settings');
const { createGoogleOAuthProvider } = require('./google-oauth-provider');
const { createMailboxService } = require('./mailbox-service');

const provider = createGoogleOAuthProvider({ settings });
const service = createMailboxService({ settings, models, googleProvider: provider });

module.exports = service;
