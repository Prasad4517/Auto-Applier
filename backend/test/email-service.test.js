'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createSmtpTransport } = require('../src/config/mail-config');
const { EmailDeliveryError, createEmailService } = require('../src/services/email-service');

const settings = {
  frontendUrl: 'http://localhost:5173',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: 'admin@example.com',
  smtpAppPassword: 'test-app-password',
  emailFromName: 'Auto-Applier',
};

function fakeTransport(overrides = {}) {
  return {
    sendMail: async () => ({ messageId: 'smtp-message-id', accepted: ['candidate@example.com'] }),
    verify: async () => true,
    ...overrides,
  };
}

test('SMTP transport uses configured host, TLS, and Gmail app credentials', () => {
  let config;
  const client = { createTransport: (value) => { config = value; return fakeTransport(); } };

  const transport = createSmtpTransport(settings, client);

  assert.equal(typeof transport.sendMail, 'function');
  assert.equal(config.host, 'smtp.gmail.com');
  assert.equal(config.port, 465);
  assert.equal(config.secure, true);
  assert.deepEqual(config.auth, { user: settings.smtpUser, pass: settings.smtpAppPassword });
});

test('verification email uses the admin SMTP sender and includes a usable escaped link', async () => {
  let message;
  const service = createEmailService({
    settings,
    transport: fakeTransport({ sendMail: async (payload) => { message = payload; return { messageId: 'smtp-message-id', accepted: [payload.to] }; } }),
  });

  const result = await service.sendVerificationEmail(
    { name: '<Rae & Co>', email: 'candidate@example.com' },
    'raw-verification-token',
  );

  assert.deepEqual(message.from, { name: settings.emailFromName, address: settings.smtpUser });
  assert.equal(message.to, 'candidate@example.com');
  assert.match(message.text, /http:\/\/localhost:5173\/verify-email\?token=raw-verification-token/);
  assert.match(message.html, /&lt;Rae &amp; Co&gt;/);
  assert.doesNotMatch(message.html, /<Rae & Co>/);
  assert.equal(result.messageId, 'smtp-message-id');
});

test('password reset email uses its own route and subject', async () => {
  let message;
  const service = createEmailService({
    settings,
    transport: fakeTransport({ sendMail: async (payload) => { message = payload; return { messageId: 'reset-id', accepted: [payload.to] }; } }),
  });

  await service.sendPasswordResetEmail({ name: 'Candidate', email: 'candidate@example.com' }, 'raw-reset-token');

  assert.equal(message.subject, 'Reset your Auto-Applier password');
  assert.match(message.text, /http:\/\/localhost:5173\/reset-password\?token=raw-reset-token/);
});

test('generic sendEmail supports reusable application email templates', async () => {
  let message;
  const service = createEmailService({
    settings,
    transport: fakeTransport({ sendMail: async (payload) => { message = payload; return { messageId: 'generic-id', accepted: [payload.to] }; } }),
  });

  const result = await service.sendEmail({ to: 'hr@example.com', subject: 'Application', text: 'Resume attached separately.' });

  assert.equal(message.to, 'hr@example.com');
  assert.equal(message.subject, 'Application');
  assert.equal(message.text, 'Resume attached separately.');
  assert.equal(result.messageId, 'generic-id');
});

test('a separate authorized transport can send from a user address without the admin SMTP password', async () => {
  let message;
  const userTransport = fakeTransport({ sendMail: async (payload) => { message = payload; return { messageId: 'user-id', accepted: [payload.to] }; } });
  const service = createEmailService({
    settings: { frontendUrl: settings.frontendUrl, fromAddress: 'user@example.com', emailFromName: 'Auto-Applier' },
    transport: userTransport,
  });

  assert.equal(service.isConfigured(), true);
  const result = await service.sendEmail({ to: 'hr@example.com', subject: 'Application', text: 'Reviewed by the user.' });

  assert.equal(message.from.address, 'user@example.com');
  assert.equal(result.messageId, 'user-id');
});

test('missing SMTP configuration is reported as a safe delivery failure', async () => {
  const service = createEmailService({ settings: { ...settings, smtpAppPassword: '' } });

  await assert.rejects(
    service.sendVerificationEmail({ name: 'Candidate', email: 'candidate@example.com' }, 'token'),
    (error) => error instanceof EmailDeliveryError && error.configurationMissing === true,
  );
});

test('SMTP send errors are normalized without exposing provider diagnostics', async () => {
  const service = createEmailService({
    settings,
    transport: fakeTransport({ sendMail: async () => { throw new Error('private SMTP diagnostics'); } }),
  });

  await assert.rejects(
    service.sendEmail({ to: 'candidate@example.com', subject: 'Verification', text: 'Test' }),
    (error) => error instanceof EmailDeliveryError && !error.message.includes('private SMTP diagnostics'),
  );
});

test('SMTP refusal is treated as a delivery failure', async () => {
  const service = createEmailService({ settings, transport: fakeTransport({ sendMail: async () => ({ accepted: [], rejected: ['candidate@example.com'] }) }) });

  await assert.rejects(
    service.sendEmail({ to: 'candidate@example.com', subject: 'Verification', text: 'Test' }),
    (error) => error instanceof EmailDeliveryError,
  );
});

test('SMTP connection verification succeeds or returns a safe delivery error', async () => {
  const service = createEmailService({ settings, transport: fakeTransport() });
  assert.equal(await service.verifyConnection(), true);

  const unavailableService = createEmailService({
    settings,
    transport: fakeTransport({ verify: async () => { throw new Error('private SMTP diagnostics'); } }),
  });
  await assert.rejects(unavailableService.verifyConnection(), (error) => error instanceof EmailDeliveryError);
});
