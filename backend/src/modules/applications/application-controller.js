'use strict';

const applicationService = require('./application-service-instance');

async function list(request, response, next) {
  try {
    return response.status(200).json({ data: await applicationService.listApplications(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list };
