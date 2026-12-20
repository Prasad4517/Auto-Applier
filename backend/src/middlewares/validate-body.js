'use strict';

const AppError = require('../errors/app-error');

function validateBody(schema, location = 'body') {
  return (request, response, next) => {
    const result = schema.safeParse(request[location]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      return next(new AppError(400, 'VALIDATION_ERROR', 'Check the submitted fields and try again.', details));
    }
    request[location === 'query' ? 'validatedQuery' : 'validatedBody'] = result.data;
    return next();
  };
}

module.exports = validateBody;
