'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const requireAuth = require('../../middlewares/require-auth');
const controller = require('./opportunity-controller');
const { USER_IMPORT_RATE_LIMIT, USER_IMPORT_RATE_WINDOW_MS } = require('../../constants/discovery-constants');

const jobsRouter = express.Router();
jobsRouter.use(requireAuth);
const importLimiter = rateLimit({
  windowMs: USER_IMPORT_RATE_WINDOW_MS,
  limit: USER_IMPORT_RATE_LIMIT,
  keyGenerator: (request) => request.auth.user.id,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many job import requests. Try again later.' } },
});
jobsRouter.post('/import', importLimiter, controller.importJob);
jobsRouter.get('/summary', controller.getOpportunitySummary);
jobsRouter.get('/matches', controller.listJobs);
jobsRouter.get('/', controller.listJobs);
jobsRouter.get('/:jobId', controller.getJob);

const walkinRouter = express.Router();
walkinRouter.use(requireAuth);
walkinRouter.get('/matches', controller.listWalkinDrives);
walkinRouter.get('/', controller.listWalkinDrives);
walkinRouter.get('/:driveId', controller.getWalkinDrive);

const applicationsRouter = express.Router();
applicationsRouter.use(requireAuth);
applicationsRouter.get('/', controller.listApplications);
applicationsRouter.post('/jobs/:jobId/draft', controller.createApplicationDraft);
applicationsRouter.post('/:applicationId/mark-sent', controller.markApplicationSent);

const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);
notificationsRouter.get('/', controller.listNotifications);
notificationsRouter.patch('/:notificationId/read', controller.markNotificationRead);

const preferencesRouter = express.Router();
preferencesRouter.use(requireAuth);
preferencesRouter.get('/', controller.getNotificationPreferences);
preferencesRouter.put('/', controller.updateNotificationPreferences);

module.exports = { applicationsRouter, jobsRouter, notificationsRouter, preferencesRouter, walkinRouter };
