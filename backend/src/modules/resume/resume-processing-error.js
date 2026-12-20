'use strict';

class ResumeProcessingError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.name = 'ResumeProcessingError';
    this.code = code;
    this.retryable = retryable;
  }
}

module.exports = { ResumeProcessingError };
