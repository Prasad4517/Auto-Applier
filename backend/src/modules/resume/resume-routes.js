'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const AppError = require('../../errors/app-error');
const resumeSettings = require('../../config/resume-settings');
const requireAuth = require('../../middlewares/require-auth');
const resumeController = require('./resume-controller');
const validateResumeId = require('../../middlewares/validate-resume-id');

const router = express.Router();
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'UPLOAD_RATE_LIMITED', message: 'Too many resume uploads. Try again later.' } },
});
const retryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 6,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RETRY_RATE_LIMITED', message: 'Too many resume retries. Try again later.' } },
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: resumeSettings.maxFileBytes, files: 1, fields: 8, parts: 10 },
});

router.use(requireAuth);
router.get('/', resumeController.list);
router.post('/upload', uploadLimiter, (request, response, next) => {
  upload.single('resume')(request, response, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError(413, 'RESUME_FILE_TOO_LARGE', 'Resume files must be 10 MB or smaller.'));
      }
      if (error.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(new AppError(400, 'UNEXPECTED_UPLOAD_FIELD', 'Upload exactly one file using the resume field.'));
      }
      return next(new AppError(400, 'UPLOAD_INVALID', 'The resume upload could not be read.'));
    }
    return next(error);
  });
}, resumeController.upload);
router.param('resumeId', (request, response, next) => validateResumeId(request, response, next));
router.get('/:resumeId/status', resumeController.status);
router.get('/:resumeId/extracted-data', resumeController.extractedData);
router.get('/:resumeId/file', resumeController.download);
router.put('/:resumeId/confirm', resumeController.confirm);
router.post('/:resumeId/retry', retryLimiter, resumeController.retry);
router.delete('/:resumeId', resumeController.remove);

module.exports = router;
