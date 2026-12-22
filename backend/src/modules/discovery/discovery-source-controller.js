'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const sourceRegistry = require('./source-registry-service');
const atsBoardDiscovery = require('./ats-board-discovery');
const duplicateReview = require('./duplicate-review-service');

function requireAdmin(request) {
  if (!settings.adminEmail || request.auth.user.email.toLowerCase() !== settings.adminEmail) {
    throw new AppError(403, 'DISCOVERY_ADMIN_REQUIRED', 'Only the configured discovery administrator can manage job sources.');
  }
}

async function list(request, response, next) {
  try {
    requireAdmin(request);
    return response.status(200).json({ data: await sourceRegistry.listSources() });
  } catch (error) {
    return next(error);
  }
}

async function create(request, response, next) {
  try {
    requireAdmin(request);
    return response.status(201).json({ data: await sourceRegistry.createSource(request.body) });
  } catch (error) {
    return next(error);
  }
}

async function update(request, response, next) {
  try {
    requireAdmin(request);
    return response.status(200).json({ data: await sourceRegistry.updateSource(request.params.sourceId, request.body) });
  } catch (error) {
    return next(error);
  }
}

async function validateBoard(request, response, next) {
  try {
    requireAdmin(request);
    return response.status(200).json({ data: await atsBoardDiscovery.validateDiscoveredBoard(request.params.sourceId) });
  } catch (error) {
    return next(error);
  }
}

async function duplicates(request, response, next) {
  try {
    requireAdmin(request);
    return response.status(200).json({ data: await duplicateReview.listPendingDuplicates() });
  } catch (error) {
    return next(error);
  }
}

async function reviewDuplicate(request, response, next) {
  try {
    requireAdmin(request);
    const candidate = await duplicateReview.reviewDuplicate(request.params.candidateId, request.body?.decision, request.auth.user.id);
    return response.status(200).json({ data: candidate });
  } catch (error) {
    return next(error);
  }
}

module.exports = { create, duplicates, list, reviewDuplicate, update, validateBoard };
