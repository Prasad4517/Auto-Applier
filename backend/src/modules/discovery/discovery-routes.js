'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const requireAuth = require('../../middlewares/require-auth');
const controller = require('./discovery-controller');

const router = express.Router();
const runLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 2,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many discovery requests. Try again later.' } },
});

router.use(requireAuth);
router.get('/status', controller.status);
router.post('/run', runLimiter, controller.run);

module.exports = router;
