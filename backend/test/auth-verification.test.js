'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const bcrypt = require('bcrypt');
const { User, AuthToken, UserSession, sequelize } = require('../src/models');
const authSettings = require('../src/config/auth-settings');
const { EmailDeliveryError } = require('../src/services/email-service');
const emailService = require('../src/services/email-service');
const authService = require('../src/services/auth-service');

const emailInput = {
  name: 'Test Candidate',
  email: 'candidate@example.com',
  password: 'long-enough-password-123',
};

function mockTransaction(t) {
  t.mock.method(sequelize, 'transaction', async (...args) => {
    const callback = typeof args[0] === 'function' ? args[0] : args[1];
    return callback({ LOCK: { UPDATE: 'UPDATE' } });
  });
}

function mockUser(overrides = {}) {
  const user = {
    id: 'user-1',
    name: emailInput.name,
    email: emailInput.email,
    status: 'active',
    email_verified_at: null,
    update: async (values) => Object.assign(user, values),
    ...overrides,
  };
  return user;
}

test('signup creates an unverified account and sends a hashed-token verification link', async (t) => {
  const terminalLog = t.mock.method(console, 'info', () => {});
  mockTransaction(t);
  t.mock.method(bcrypt, 'hash', async () => 'bcrypt-hash');
  const user = mockUser();
  t.mock.method(User, 'create', async () => user);
  let savedToken;
  t.mock.method(AuthToken, 'create', async (values) => { savedToken = values; return values; });
  let sentMessage;
  t.mock.method(emailService, 'sendVerificationEmail', async (...args) => {
    sentMessage = args;
    return { messageId: 'smtp-message-id', smtpResponse: '250 queued', acceptedCount: 1, rejectedCount: 0 };
  });

  const result = await authService.signup(emailInput);

  assert.equal(result.accountCreated, true);
  assert.equal(result.verificationEmailStatus, 'accepted');
  assert.equal(savedToken.user_id, user.id);
  assert.equal(savedToken.token_type, 'email_verification');
  assert.equal(savedToken.token_hash, crypto.createHash('sha256').update(sentMessage[1]).digest('hex'));
  assert.notEqual(savedToken.token_hash, sentMessage[1]);
  assert.equal(sentMessage[0], user);
  assert.equal(user.email_verified_at, null);
  assert.equal(terminalLog.mock.callCount(), 1);
  assert.equal(terminalLog.mock.calls[0].arguments[0], '[mail] Verification email accepted by SMTP.');
  assert.deepEqual(terminalLog.mock.calls[0].arguments[1], {
    recipient: 'c***e@example.com',
    messageId: 'smtp-message-id',
    smtpResponse: '250 queued',
    acceptedCount: 1,
    rejectedCount: 0,
  });
});

test('signup keeps the account and reports unavailable when the provider rejects delivery', async (t) => {
  const terminalLog = t.mock.method(console, 'info', () => {});
  mockTransaction(t);
  t.mock.method(bcrypt, 'hash', async () => 'bcrypt-hash');
  t.mock.method(User, 'create', async () => mockUser());
  t.mock.method(AuthToken, 'create', async (values) => values);
  t.mock.method(emailService, 'sendVerificationEmail', async () => { throw new EmailDeliveryError(); });

  const result = await authService.signup(emailInput);

  assert.equal(result.accountCreated, true);
  assert.equal(result.verificationEmailStatus, 'unavailable');
  assert.match(result.message, /could not be sent/i);
  assert.equal(terminalLog.mock.callCount(), 0);
});

test('duplicate signup returns a conflict without sending another verification email', async (t) => {
  mockTransaction(t);
  t.mock.method(bcrypt, 'hash', async () => 'bcrypt-hash');
  const duplicateError = new Error('duplicate');
  duplicateError.name = 'SequelizeUniqueConstraintError';
  t.mock.method(User, 'create', async () => { throw duplicateError; });
  const sendEmail = t.mock.method(emailService, 'sendVerificationEmail', async () => {});

  await assert.rejects(authService.signup(emailInput), (error) => error.status === 409 && error.code === 'EMAIL_ALREADY_REGISTERED');
  assert.equal(sendEmail.mock.callCount(), 0);
});

test('resend rotates the old token and suppresses provider details', async (t) => {
  mockTransaction(t);
  const user = mockUser();
  t.mock.method(User, 'findOne', async () => user);
  let tokenUpdate;
  let tokenCreate;
  t.mock.method(AuthToken, 'update', async (values, options) => { tokenUpdate = { values, options }; return [1]; });
  t.mock.method(AuthToken, 'create', async (values) => { tokenCreate = values; return values; });
  t.mock.method(emailService, 'sendVerificationEmail', async () => { throw new EmailDeliveryError(); });

  const result = await authService.resendVerification({ email: user.email });

  assert.match(result.message, /eligible/i);
  assert.equal(result.verificationEmailStatus, 'unavailable');
  assert.equal(tokenUpdate.options.where.user_id, user.id);
  assert.equal(tokenUpdate.options.where.used_at, null);
  assert.equal(tokenCreate.user_id, user.id);
  assert.equal(tokenCreate.token_type, 'email_verification');
  assert.match(tokenCreate.token_hash, /^[a-f0-9]{64}$/);
});

test('resend confirms provider acceptance in development', async (t) => {
  const terminalLog = t.mock.method(console, 'info', () => {});
  mockTransaction(t);
  const user = mockUser();
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(AuthToken, 'update', async () => [1]);
  t.mock.method(AuthToken, 'create', async (values) => values);
  const sendEmail = t.mock.method(emailService, 'sendVerificationEmail', async () => ({
    messageId: 'resend-message-id',
    smtpResponse: '250 queued',
    acceptedCount: 1,
    rejectedCount: 0,
  }));

  const result = await authService.resendVerification({ email: user.email });

  assert.equal(result.verificationEmailStatus, 'accepted');
  assert.equal(sendEmail.mock.callCount(), 1);
  assert.equal(terminalLog.mock.calls[0].arguments[1].recipient, 'c***e@example.com');
});

test('resend gives the same response for unknown, verified, and inactive accounts', async (t) => {
  mockTransaction(t);
  const users = [null, mockUser({ email_verified_at: new Date() }), mockUser({ status: 'inactive' })];
  let index = 0;
  t.mock.method(User, 'findOne', async () => users[index++]);
  const createToken = t.mock.method(AuthToken, 'create', async () => { throw new Error('must not create token'); });
  const sendEmail = t.mock.method(emailService, 'sendVerificationEmail', async () => { throw new Error('must not send'); });

  const responses = [];
  for (let i = 0; i < users.length; i += 1) {
    responses.push(await authService.resendVerification({ email: `candidate-${i}@example.com` }));
  }

  assert.deepEqual(responses[0], responses[1]);
  assert.deepEqual(responses[1], responses[2]);
  assert.equal(responses[0].verificationEmailStatus, 'not_attempted');
  assert.equal(createToken.mock.callCount(), 0);
  assert.equal(sendEmail.mock.callCount(), 0);
});

test('production resend keeps the generic response without exposing account status', async (t) => {
  const previousEnvironment = authSettings.nodeEnvironment;
  authSettings.nodeEnvironment = 'production';
  t.after(() => { authSettings.nodeEnvironment = previousEnvironment; });
  t.mock.method(User, 'findOne', async () => null);

  const result = await authService.resendVerification({ email: 'unknown@example.com' });

  assert.deepEqual(Object.keys(result), ['message']);
});

test('verification link checks validate without consuming the token', async (t) => {
  const user = mockUser();
  const authToken = { user, used_at: null, expires_at: new Date(Date.now() + 60_000) };
  const findToken = t.mock.method(AuthToken, 'findOne', async () => authToken);

  assert.deepEqual(await authService.checkVerificationToken({ token: 'test-token-value' }), { valid: true });
  assert.equal(findToken.mock.callCount(), 1);
  assert.equal(authToken.used_at, null);
});

test('email confirmation marks the account verified and consumes its verification tokens', async (t) => {
  mockTransaction(t);
  const user = mockUser();
  const authToken = { user_id: user.id, used_at: null, expires_at: new Date(Date.now() + 60_000) };
  t.mock.method(AuthToken, 'findOne', async () => authToken);
  t.mock.method(User, 'findByPk', async () => user);
  let consumed;
  t.mock.method(AuthToken, 'update', async (values, options) => { consumed = { values, options }; return [1]; });

  const result = await authService.verifyEmail({ token: 'test-token-value' });

  assert.match(result.message, /Email verified/);
  assert.ok(user.email_verified_at instanceof Date);
  assert.ok(consumed.values.used_at instanceof Date);
  assert.equal(consumed.options.where.user_id, user.id);
  assert.equal(consumed.options.where.token_type, 'email_verification');
});

test('expired and invalid verification tokens are rejected', async (t) => {
  mockTransaction(t);
  t.mock.method(AuthToken, 'findOne', async () => ({ used_at: null, expires_at: new Date(Date.now() - 1) }));
  const lookupUser = t.mock.method(User, 'findByPk', async () => { throw new Error('expired token must stop before user lookup'); });

  await assert.rejects(authService.verifyEmail({ token: 'expired-token-value' }), (error) => error.status === 400 && error.code === 'INVALID_OR_EXPIRED_TOKEN');
  assert.equal(lookupUser.mock.callCount(), 0);
});

test('sign-in is blocked until the email is verified', async (t) => {
  t.mock.method(User, 'findOne', async () => ({ id: 'user-1', password_hash: 'bcrypt-hash' }));
  t.mock.method(bcrypt, 'compare', async () => true);
  t.mock.method(User, 'findByPk', async () => mockUser());
  const createSession = t.mock.method(UserSession, 'create', async () => { throw new Error('must not create session'); });

  await assert.rejects(
    authService.signin({ email: emailInput.email, password: emailInput.password }),
    (error) => error.status === 403 && error.code === 'EMAIL_NOT_VERIFIED',
  );
  assert.equal(createSession.mock.callCount(), 0);
});
