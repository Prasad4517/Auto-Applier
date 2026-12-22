'use strict';

const opportunityService = require('./opportunity-service');
const jobImportService = require('./job-import-service');

async function importJob(request, response, next) {
  try {
    return response.status(201).json({ data: await jobImportService.importJob(request.auth.user.id, request.body) });
  } catch (error) {
    return next(error);
  }
}

async function listJobs(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.listJobs(request.auth.user.id, request.query) });
  } catch (error) {
    return next(error);
  }
}

async function getOpportunitySummary(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.getOpportunitySummary(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function getJob(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.getJob(request.auth.user.id, request.params.jobId) });
  } catch (error) {
    return next(error);
  }
}

async function listWalkinDrives(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.listWalkinDrives(request.auth.user.id, request.query) });
  } catch (error) {
    return next(error);
  }
}

async function getWalkinDrive(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.getWalkinDrive(request.auth.user.id, request.params.driveId) });
  } catch (error) {
    return next(error);
  }
}

async function createApplicationDraft(request, response, next) {
  try {
    const application = await opportunityService.createApplicationDraft(request.auth.user.id, request.params.jobId);
    return response.status(201).json({ data: application });
  } catch (error) {
    return next(error);
  }
}

async function listApplications(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.listApplications(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function markApplicationSent(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.markApplicationSent(request.auth.user.id, request.params.applicationId) });
  } catch (error) {
    return next(error);
  }
}

async function listNotifications(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.listNotifications(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function markNotificationRead(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.markNotificationRead(request.auth.user.id, request.params.notificationId) });
  } catch (error) {
    return next(error);
  }
}

async function getNotificationPreferences(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.getNotificationPreferences(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function updateNotificationPreferences(request, response, next) {
  try {
    return response.status(200).json({ data: await opportunityService.updateNotificationPreferences(request.auth.user.id, request.body) });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  importJob,
  createApplicationDraft,
  getJob,
  getOpportunitySummary,
  getNotificationPreferences,
  getWalkinDrive,
  listApplications,
  listJobs,
  listNotifications,
  listWalkinDrives,
  markApplicationSent,
  markNotificationRead,
  updateNotificationPreferences,
};
