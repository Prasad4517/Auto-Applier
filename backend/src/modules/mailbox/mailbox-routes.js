'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const requireAuth = require('../../middlewares/require-auth');
const validateBody = require('../../middlewares/validate-body');
const controller = require('./mailbox-controller');

const router = express.Router();
const callbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many Gmail authorization callbacks. Try again later.' } },
});
const connectLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many Gmail connection attempts. Try again later.' } },
});
const actionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many email permission changes. Try again shortly.' } },
});

const enableConsentSchema = z.object({
  policyVersion: z.string().min(1).max(64),
  resumeId: z.string().uuid(),
}).strict();
const updateConsentSchema = z.object({
  action: z.enum(['pause', 'resume', 'withdraw']),
}).strict();

router.get('/google/callback', callbackLimiter, controller.callback);
router.get('/google/status', requireAuth, controller.status);
router.post('/google/connect', requireAuth, connectLimiter, controller.startConnection);
router.delete('/google/connection', requireAuth, actionLimiter, controller.disconnect);
router.post('/automatic-send-consent', requireAuth, actionLimiter, validateBody(enableConsentSchema), controller.enableConsent);
router.patch('/automatic-send-consent', requireAuth, actionLimiter, validateBody(updateConsentSchema), controller.updateConsent);

module.exports = router;
