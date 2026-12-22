'use strict';

const cors = require('cors');
const express = require('express');
const cookieParser = require('cookie-parser');
const AppError = require('./errors/app-error');
const authSettings = require('./config/auth-settings');
const authRouter = require('./routes/auth');
const healthRouter = require('./routes/health');
const resumeRouter = require('./modules/resume/resume-routes');
const profileRouter = require('./modules/profile/profile-routes');
const discoveryRouter = require('./modules/discovery/discovery-routes');
const mailboxRouter = require('./modules/mailbox/mailbox-routes');
const applicationsRouter = require('./modules/applications/application-routes');
const { jobsRouter, notificationsRouter, preferencesRouter, walkinRouter } = require('./modules/discovery/opportunity-routes');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', authSettings.trustProxyHops);
app.use((request, response, next) => {
  response.set('X-Content-Type-Options', 'nosniff');
  response.set('Referrer-Policy', 'no-referrer');
  return next();
});
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || authSettings.allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed.'));
  },
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/api/health', healthRouter);
app.use('/api/auth', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  response.set('Pragma', 'no-cache');
  return next();
});
app.use('/api/auth', authRouter);
app.use('/api/resumes', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  return next();
}, resumeRouter);
app.use('/api/profile', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  return next();
}, profileRouter);
app.use('/api/discovery', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  return next();
}, discoveryRouter);
app.use('/api/email', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  response.set('Pragma', 'no-cache');
  return next();
}, mailboxRouter);
app.use('/api/jobs', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  return next();
}, jobsRouter);
app.use('/api/walkin-drives', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  return next();
}, walkinRouter);
app.use('/api/applications', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  return next();
}, applicationsRouter);
app.use('/api/notifications', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  return next();
}, notificationsRouter);
app.use('/api/notification-preferences', (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  return next();
}, preferencesRouter);

app.use((request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
});

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
  if (status >= 500) {
    const databaseCode = error.original?.code || error.parent?.code || error.code;
    console.error('Request failed:', error.name || 'UnknownError', databaseCode || '');
  }
  const payload = {
    error: {
      code: status >= 500 ? 'INTERNAL_ERROR' : (error.code || 'REQUEST_FAILED'),
      message: status >= 500 ? 'Internal server error.' : error.message,
    },
  };
  if (status < 500 && Array.isArray(error.details)) payload.error.details = error.details;
  return response.status(status).json(payload);
});

module.exports = app;
