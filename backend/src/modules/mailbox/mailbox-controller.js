'use strict';

const googleMailSettings = require('../../config/google-mail-settings');
const mailboxService = require('./mailbox-service-instance');

async function status(request, response, next) {
  try {
    return response.status(200).json({ data: await mailboxService.getStatus(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function startConnection(request, response, next) {
  try {
    return response.status(200).json({ data: await mailboxService.startConnection(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function callback(request, response) {
  const outcome = await mailboxService.completeConnection({
    state: request.query.state,
    code: request.query.code,
    providerError: request.query.error,
  });
  const redirectUrl = new URL(googleMailSettings.frontendSettingsUrl);
  redirectUrl.searchParams.set('gmail', outcome);
  return response.redirect(303, redirectUrl.toString());
}

async function enableConsent(request, response, next) {
  try {
    const state = await mailboxService.saveConsent(request.auth.user.id, request.validatedBody.policyVersion, request.validatedBody.resumeId);
    return response.status(200).json({ data: { state } });
  } catch (error) {
    return next(error);
  }
}

async function updateConsent(request, response, next) {
  try {
    const state = await mailboxService.updateConsent(request.auth.user.id, request.validatedBody.action);
    return response.status(200).json({ data: { state } });
  } catch (error) {
    return next(error);
  }
}

async function disconnect(request, response, next) {
  try {
    return response.status(200).json({ data: await mailboxService.disconnect(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

module.exports = { callback, disconnect, enableConsent, startConnection, status, updateConsent };
