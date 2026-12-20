'use strict';

const crypto = require('node:crypto');
require('./database-settings');

const nodeEnvironment = process.env.NODE_ENV || 'development';
const configuredSecret = process.env.JWT_ACCESS_SECRET || '';
if (nodeEnvironment === 'production' && Buffer.byteLength(configuredSecret, 'utf8') < 32) {
  throw new Error('JWT_ACCESS_SECRET must contain at least 32 bytes in production.');
}

const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
try {
  const parsed = new URL(frontendUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
} catch (error) {
  throw new Error('FRONTEND_URL must be a valid HTTP or HTTPS URL.');
}

const allowedOrigins = (process.env.CORS_ORIGINS || frontendUrl)
  .split(',')
  .map((origin) => {
    try {
      const parsed = new URL(origin.trim());
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
      return parsed.origin;
    } catch (error) {
      throw new Error('Every CORS_ORIGINS entry must be a valid HTTP or HTTPS URL.');
    }
  });
const sameSite = (process.env.COOKIE_SAME_SITE || 'lax').toLowerCase();
if (!['strict', 'lax', 'none'].includes(sameSite)) {
  throw new Error('COOKIE_SAME_SITE must be lax, strict, or none.');
}
const secureCookie = nodeEnvironment === 'production' || process.env.COOKIE_SECURE === 'true';
if (sameSite === 'none' && !secureCookie) {
  throw new Error('COOKIE_SAME_SITE=none requires COOKIE_SECURE=true or production mode.');
}
const trustProxyHops = process.env.TRUST_PROXY_HOPS === undefined || process.env.TRUST_PROXY_HOPS === ''
  ? 0
  : Number(process.env.TRUST_PROXY_HOPS);
if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 10) {
  throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 10.');
}

module.exports = {
  accessTokenSecret: configuredSecret || crypto.randomBytes(64).toString('base64url'),
  accessTokenLifetime: '15m',
  accessTokenIssuer: process.env.JWT_ISSUER || 'auto-applier-api',
  accessTokenAudience: process.env.JWT_AUDIENCE || 'auto-applier-web',
  refreshTokenLifetimeMs: 7 * 24 * 60 * 60 * 1000,
  emailVerificationLifetimeMs: 30 * 60 * 1000,
  passwordResetLifetimeMs: 30 * 60 * 1000,
  frontendUrl: frontendUrl.replace(/\/$/, ''),
  allowedOrigins,
  trustProxyHops,
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || '',
  refreshCookieName: 'auto_applier_refresh',
  refreshCookieOptions: {
    httpOnly: true,
    secure: secureCookie,
    sameSite,
    path: '/api/auth',
  },
};
