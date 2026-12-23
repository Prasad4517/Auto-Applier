'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const requireAuth = require('../../middlewares/require-auth');
const controller = require('./discovery-controller');
const sourceController = require('./discovery-source-controller');
const dashboardController = require('./discovery-dashboard-controller');
const {
  DISCOVERY_MANUAL_RUN_COOLDOWN_MS,
  DISCOVERY_MANUAL_RUN_RATE_LIMIT,
  DISCOVERY_PREVIEW_RATE_LIMIT,
  DISCOVERY_PREVIEW_RATE_WINDOW_MS,
} = require('../../constants/discovery-constants');

const router = express.Router();
const manualRunLimiter = DISCOVERY_MANUAL_RUN_COOLDOWN_MS > 0
  ? rateLimit({
    windowMs: DISCOVERY_MANUAL_RUN_COOLDOWN_MS,
    limit: DISCOVERY_MANUAL_RUN_RATE_LIMIT,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (request) => request.auth.user.id,
    skipFailedRequests: true,
    message: { error: { code: 'DISCOVERY_MANUAL_RUN_COOLDOWN', message: 'A manual discovery run was requested recently. Wait for the cooldown before starting another run.' } },
    handler: (_request, response) => {
      console.warn('[discovery][manual] Run request rejected by cooldown.', { cooldownMs: DISCOVERY_MANUAL_RUN_COOLDOWN_MS });
      return response.status(429).json({
        error: {
          code: 'DISCOVERY_MANUAL_RUN_COOLDOWN',
          message: 'A manual discovery run was requested recently. Wait for the cooldown before starting another run.',
        },
      });
    },
  })
  : (_request, _response, next) => next();
const previewLimiter = rateLimit({
  windowMs: DISCOVERY_PREVIEW_RATE_WINDOW_MS,
  limit: DISCOVERY_PREVIEW_RATE_LIMIT,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many discovery preview requests. Try again later.' } },
});

router.use(requireAuth);
router.get('/status', controller.status);
router.get('/dashboard', dashboardController.dashboard);
router.get('/runs', dashboardController.runs);
router.get('/runs/:runId', dashboardController.runDetail);
router.get('/metrics/providers', dashboardController.providers);
router.get('/metrics/queries', dashboardController.queries);
router.get('/metrics/coverage', dashboardController.coverage);
router.get('/metrics/health', dashboardController.health);
router.post('/run', manualRunLimiter, controller.run);
router.post('/provider-search/brave-preview', previewLimiter, controller.previewBrave);
router.get('/sources', sourceController.list);
router.post('/sources', sourceController.create);
router.put('/sources/:sourceId', sourceController.update);
router.post('/sources/:sourceId/validate', sourceController.validateBoard);
router.get('/duplicate-candidates', sourceController.duplicates);
router.patch('/duplicate-candidates/:candidateId', sourceController.reviewDuplicate);

module.exports = router;
