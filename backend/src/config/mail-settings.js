'use strict';

const smtpPort = process.env.SMTP_PORT === undefined || process.env.SMTP_PORT === '' ? 465 : Number(process.env.SMTP_PORT);
if (!Number.isSafeInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
  throw new Error('SMTP_PORT must be an integer between 1 and 65535.');
}

const smtpSecureValue = process.env.SMTP_SECURE;
if (smtpSecureValue !== undefined && !['true', 'false'].includes(smtpSecureValue.toLowerCase())) {
  throw new Error('SMTP_SECURE must be true or false.');
}

module.exports = Object.freeze({
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort,
  smtpSecure: smtpSecureValue === undefined ? smtpPort === 465 : smtpSecureValue.toLowerCase() === 'true',
  smtpUser: (process.env.GMAIL_USER || '').trim(),
  smtpAppPassword: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, ''),
  emailFromName: process.env.EMAIL_FROM_NAME || 'Auto-Applier',
});
