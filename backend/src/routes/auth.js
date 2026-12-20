'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const AppError = require('../errors/app-error');
const authSettings = require('../config/auth-settings');
const authController = require('../controllers/auth-controller');
const validateBody = require('../middlewares/validate-body');
const requireAuth = require('../middlewares/require-auth');
const {
  signupSchema,
  signinSchema,
  emailSchema,
  tokenSchema,
  resetPasswordSchema,
} = require('../validation/auth-schemas');

const router = express.Router();
router.use((request, response, next) => {
  if (request.method !== 'POST') return next();
  const origin = request.get('origin');
  if (!origin || authSettings.allowedOrigins.includes(origin)) return next();
  return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed.'));
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' } },
});
const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many email requests. Try again later.' } },
});

router.post('/signup', authLimiter, validateBody(signupSchema), authController.signup);
router.post('/signin', authLimiter, validateBody(signinSchema), authController.signin);
router.get('/verify-email', authLimiter, validateBody(tokenSchema, 'query'), authController.checkVerification);
router.post('/verify-email', authLimiter, validateBody(tokenSchema), authController.verifyEmail);
router.post('/resend-verification', emailLimiter, validateBody(emailSchema), authController.resendVerification);
router.post('/refresh', authLimiter, authController.refresh);
router.post('/logout', authController.logout);
router.post('/forgot-password', emailLimiter, validateBody(emailSchema), authController.forgotPassword);
router.post('/reset-password', authLimiter, validateBody(resetPasswordSchema), authController.resetPassword);
router.get('/me', requireAuth, authController.me);

module.exports = router;
