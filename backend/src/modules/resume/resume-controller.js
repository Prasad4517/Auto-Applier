'use strict';

const resumeService = require('./resume-service');

async function upload(request, response, next) {
  try {
    const processingConsent = request.body?.resumeProcessingConsent === 'true';
    const resume = await resumeService.uploadResume(request.auth.user.id, request.file, processingConsent);
    return response.status(202).json({ success: true, message: 'Resume stored and queued for processing.', data: resume });
  } catch (error) {
    return next(error);
  }
}

async function list(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.listResumes(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function status(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.getResumeStatus(request.auth.user.id, request.params.resumeId) });
  } catch (error) {
    return next(error);
  }
}

async function extractedData(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.getExtractedData(request.auth.user.id, request.params.resumeId) });
  } catch (error) {
    return next(error);
  }
}

async function retry(request, response, next) {
  try {
    return response.status(202).json({ data: await resumeService.retryResume(request.auth.user.id, request.params.resumeId) });
  } catch (error) {
    return next(error);
  }
}

async function download(request, response, next) {
  try {
    const file = await resumeService.getResumeFile(request.auth.user.id, request.params.resumeId);
    response.set('Cache-Control', 'private, no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('Content-Type', file.contentType);
    return response.download(file.path, file.filename, (error) => {
      if (error && !response.headersSent) next(error);
    });
  } catch (error) {
    return next(error);
  }
}

async function confirm(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.confirmResume(request.auth.user.id, request.params.resumeId, request.body) });
  } catch (error) {
    return next(error);
  }
}

async function remove(request, response, next) {
  try {
    await resumeService.deleteResume(request.auth.user.id, request.params.resumeId);
    return response.status(204).end();
  } catch (error) {
    return next(error);
  }
}

async function getProfile(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.getProfile(request.auth.user.id) });
  } catch (error) {
    return next(error);
  }
}

async function updateProfile(request, response, next) {
  try {
    return response.status(200).json({ data: await resumeService.updateProfile(request.auth.user.id, request.body) });
  } catch (error) {
    return next(error);
  }
}

module.exports = { confirm, download, extractedData, getProfile, list, remove, retry, status, updateProfile, upload };
