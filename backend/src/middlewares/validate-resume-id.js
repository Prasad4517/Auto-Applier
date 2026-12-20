'use strict';

const AppError = require('../errors/app-error');

function validateResumeId(request, response, next) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.params.resumeId || '')) {
    return next(new AppError(400, 'INVALID_RESUME_ID', 'The resume ID is invalid.'));
  }
  return next();
}

module.exports = validateResumeId;
