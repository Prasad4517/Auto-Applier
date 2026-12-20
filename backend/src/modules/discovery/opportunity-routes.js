'use strict';

const express = require('express');
const requireAuth = require('../../middlewares/require-auth');
const controller = require('./opportunity-controller');

const jobsRouter = express.Router();
jobsRouter.use(requireAuth);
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
