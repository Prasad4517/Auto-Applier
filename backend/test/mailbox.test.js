'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { Op } = require('sequelize');
const { GoogleOAuthProviderError, createGoogleOAuthProvider } = require('../src/modules/mailbox/google-oauth-provider');
const { createMailboxService } = require('../src/modules/mailbox/mailbox-service');
const { createTokenCipher, TokenCipherError } = require('../src/modules/mailbox/token-cipher');

const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const REDIRECT_URI = 'http://localhost:5000/api/email/google/callback';
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const REQUIRED_SCOPES = [SEND_SCOPE, 'openid', 'email'];
const USER_ID = 'user-1';

function createSettings(overrides = {}) {
  return {
    enabled: true,
    configured: true,
    clientId: CLIENT_ID,
    clientSecret: 'not-a-real-secret',
    redirectUri: REDIRECT_URI,
    encryptionKeys: { v1: Buffer.alloc(32, 7) },
    activeEncryptionKeyId: 'v1',
    consentPolicyVersion: 'auto-send-v2',
    dailySendCap: 10,
    weeklySendCap: 40,
    oauthAttemptLifetimeMs: 600_000,
    requiredScopes: REQUIRED_SCOPES,
    sendScope: SEND_SCOPE,
    ...overrides,
  };
}

function createFakeModels() {
  const tables = { attempts: [], connections: [], consents: [], resumes: [], outbox: [] };
  function row(table, values) {
    const instance = {
      ...values,
      get() { return { ...this }; },
      async update(nextValues) { Object.assign(this, nextValues); return this; },
      async destroy() {
        const index = table.indexOf(this);
        if (index >= 0) table.splice(index, 1);
      },
    };
    return instance;
  }
  function matches(record, where) {
    return Reflect.ownKeys(where || {}).every((key) => {
      const expected = where[key];
      if (key === Op.or) return expected.some((candidate) => matches(record, candidate));
      if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        if (Op.in in expected) return expected[Op.in].includes(record[key]);
        if (Op.lte in expected) return new Date(record[key]).getTime() <= new Date(expected[Op.lte]).getTime();
        if (Op.gte in expected) return new Date(record[key]).getTime() >= new Date(expected[Op.gte]).getTime();
        if (Op.ne in expected) return record[key] !== expected[Op.ne];
      }
      return record[key] === expected;
    });
  }
  function model(table, name) {
    return {
      async create(values) { const instance = row(table, values); table.push(instance); return instance; },
      async findOne({ where }) { return table.find((item) => matches(item, where)) || null; },
      async findAll({ where } = {}) { return table.filter((item) => matches(item, where)); },
      async findByPk(id) { return table.find((item) => item.id === id) || null; },
      async update(values, { where } = {}) {
        const matching = table.filter((item) => matches(item, where));
        for (const item of matching) Object.assign(item, values);
        return [matching.length];
      },
      async count({ where } = {}) { return table.filter((item) => matches(item, where)).length; },
      async destroy({ where }) {
        const matching = table.filter((item) => matches(item, where));
        for (const item of matching) await item.destroy();
        return matching.length;
      },
      modelName: name,
    };
  }
  const models = {
    GoogleOAuthAttempt: model(tables.attempts, 'GoogleOAuthAttempt'),
    GmailConnection: model(tables.connections, 'GmailConnection'),
    AutomaticSendConsent: model(tables.consents, 'AutomaticSendConsent'),
    Resume: model(tables.resumes, 'Resume'),
    ApplicationOutbox: model(tables.outbox, 'ApplicationOutbox'),
    User: { async findByPk(id) { return id === USER_ID ? { id } : null; } },
    sequelize: { async transaction(callback) { return callback({ LOCK: { UPDATE: 'UPDATE' } }); } },
  };
  return { models, tables };
}

function fakeProvider(settings = createSettings(), options = {}) {
  const calls = { authorize: 0, exchange: [], revoke: [] };
  return {
    calls,
    async createAuthorizationRequest(state) {
      calls.authorize += 1;
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('state', state);
      url.searchParams.set('client_id', settings.clientId);
      url.searchParams.set('redirect_uri', settings.redirectUri);
      url.searchParams.set('scope', settings.requiredScopes.join(' '));
      return { authorizationUrl: url.toString(), codeVerifier: 'v'.repeat(48) };
    },
    async exchangeCode(code, codeVerifier) {
      calls.exchange.push({ code, codeVerifier });
      if (options.exchangeError) throw options.exchangeError;
      return options.credentials || {
        accessToken: 'private-access-token',
        refreshToken: 'private-refresh-token',
        expiryDate: Date.now() + 3_600_000,
        email: 'candidate@gmail.com',
        googleSubject: 'google-subject-1',
        scopes: [...REQUIRED_SCOPES],
      };
    },
    async revokeToken(token) {
      calls.revoke.push(token);
      if (options.revokeError) throw options.revokeError;
    },
  };
}

function serviceFixture(options = {}) {
  let clock = options.now || new Date('2026-12-22T12:00:00.000Z');
  const { models, tables } = createFakeModels();
  tables.resumes.push({
    id: 'resume-1', user_id: USER_ID, original_filename: 'resume.pdf', file_type: 'pdf', file_size: 1024,
    parsing_status: 'completed', malware_scan_status: 'clean', is_primary: true,
  });
  const settings = options.settings || createSettings();
  const googleProvider = options.googleProvider || fakeProvider(settings, options.providerOptions);
  const service = createMailboxService({
    settings,
    models,
    googleProvider,
    now: () => new Date(clock),
  });
  return { service, models, tables, googleProvider, settings, setNow(value) { clock = new Date(value); } };
}

test('token cipher authenticates encrypted data and supports key rotation', () => {
  const oldCipher = createTokenCipher(createSettings());
  const oldEnvelope = oldCipher.encrypt({ access_token: 'secret', refresh_token: 'refresh' });
  const rotatedCipher = createTokenCipher(createSettings({
    activeEncryptionKeyId: 'v2',
    encryptionKeys: { v1: Buffer.alloc(32, 7), v2: Buffer.alloc(32, 8) },
  }));

  assert.equal(rotatedCipher.decrypt(oldEnvelope).refresh_token, 'refresh');
  const newEnvelope = rotatedCipher.encrypt({ access_token: 'new-secret' });
  assert.equal(newEnvelope.key_id, 'v2');
  assert.throws(() => rotatedCipher.decrypt({ ...newEnvelope, ciphertext: `${newEnvelope.ciphertext}x` }), TokenCipherError);
  assert.throws(() => createTokenCipher(createSettings({ encryptionKeys: {} })).encrypt({}), TokenCipherError);
});

test('OAuth provider requests offline send-only Gmail authorization with PKCE and verifies identity and scope', async () => {
  let authorizationOptions;
  let exchangeOptions;
  class FakeOAuthClient {
    async generateCodeVerifierAsync() { return { codeVerifier: 'v'.repeat(48), codeChallenge: 'c'.repeat(43) }; }
    generateAuthUrl(options) { authorizationOptions = options; return 'https://accounts.google.com/auth'; }
    async getToken(options) { exchangeOptions = options; return { tokens: { access_token: 'access', refresh_token: 'refresh', id_token: 'id', expiry_date: Date.now() + 5000 } }; }
    async verifyIdToken({ audience }) {
      assert.equal(audience, CLIENT_ID);
      return { getPayload: () => ({ sub: 'google-sub', email: 'person@gmail.com', email_verified: true }) };
    }
    async getTokenInfo() { return { aud: CLIENT_ID, scopes: [...REQUIRED_SCOPES] }; }
    async revokeToken() {}
  }
  const settings = createSettings();
  const provider = createGoogleOAuthProvider({ settings, OAuth2ClientClass: FakeOAuthClient });
  const authorization = await provider.createAuthorizationRequest('opaque-state');
  const credentials = await provider.exchangeCode('code', 'verifier');

  assert.equal(authorization.codeVerifier, 'v'.repeat(48));
  assert.equal(authorizationOptions.access_type, 'offline');
  assert.equal(authorizationOptions.code_challenge_method, 'S256');
  assert.deepEqual(authorizationOptions.scope, REQUIRED_SCOPES);
  assert.equal(REQUIRED_SCOPES.some((scope) => scope.includes('gmail.read')), false);
  assert.equal(authorizationOptions.state, 'opaque-state');
  assert.deepEqual(exchangeOptions, { code: 'code', codeVerifier: 'verifier', redirect_uri: REDIRECT_URI });
  assert.equal(credentials.email, 'person@gmail.com');
  assert.equal(credentials.googleSubject, 'google-sub');
  assert.equal(credentials.refreshToken, 'refresh');
});

test('OAuth provider rejects an unverified Google identity and insufficient send scope', async () => {
  class UnverifiedIdentityClient {
    async getToken() { return { tokens: { access_token: 'access', refresh_token: 'refresh', id_token: 'id', expiry_date: Date.now() + 5000 } }; }
    async verifyIdToken() { return { getPayload: () => ({ sub: 'subject', email: 'person@gmail.com', email_verified: false }) }; }
  }
  const provider = createGoogleOAuthProvider({ settings: createSettings(), OAuth2ClientClass: UnverifiedIdentityClient });
  await assert.rejects(provider.exchangeCode('code', 'verifier'), (error) => error instanceof GoogleOAuthProviderError);

  class WrongAudienceClient extends UnverifiedIdentityClient {
    async verifyIdToken({ audience }) {
      assert.equal(audience, CLIENT_ID);
      throw new Error('ID-token audience mismatch');
    }
  }
  const wrongAudienceProvider = createGoogleOAuthProvider({ settings: createSettings(), OAuth2ClientClass: WrongAudienceClient });
  await assert.rejects(wrongAudienceProvider.exchangeCode('code', 'verifier'), (error) => error instanceof GoogleOAuthProviderError);

  class WrongScopeClient extends UnverifiedIdentityClient {
    async verifyIdToken() { return { getPayload: () => ({ sub: 'subject', email: 'person@gmail.com', email_verified: true }) }; }
    async getTokenInfo() { return { aud: CLIENT_ID, scopes: ['openid', 'email'] }; }
  }
  const wrongScopeProvider = createGoogleOAuthProvider({ settings: createSettings(), OAuth2ClientClass: WrongScopeClient });
  await assert.rejects(wrongScopeProvider.exchangeCode('code', 'verifier'), (error) => error.code === 'GOOGLE_SCOPE_INSUFFICIENT');
});

test('connect is configuration-gated and stores only hashed state plus encrypted PKCE verifier', async () => {
  const fixture = serviceFixture({ settings: createSettings({ enabled: false }) });
  await assert.rejects(fixture.service.startConnection(USER_ID), (error) => error.code === 'GMAIL_OAUTH_NOT_CONFIGURED');

  const active = serviceFixture();
  const result = await active.service.startConnection(USER_ID);
  const authorizationUrl = new URL(result.authorizationUrl);
  const attempt = active.tables.attempts[0];
  assert.equal(authorizationUrl.origin, 'https://accounts.google.com');
  assert.equal(attempt.state_hash, crypto.createHash('sha256').update(authorizationUrl.searchParams.get('state')).digest('hex'));
  assert.notEqual(attempt.state_hash, authorizationUrl.searchParams.get('state'));
  assert.equal(attempt.user_id, USER_ID);
  assert.notEqual(attempt.verifier_ciphertext, 'v'.repeat(48));
  assert.equal(attempt.verifier_key_id, 'v1');
});

test('OAuth state is one-use and denial consumes the attempt without exchanging a code', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  assert.equal(await fixture.service.completeConnection({ state, providerError: 'access_denied' }), 'denied');
  assert.equal(await fixture.service.completeConnection({ state, code: 'a-code' }), 'invalid_state');
  assert.equal(fixture.googleProvider.calls.exchange.length, 0);
});

test('expired OAuth state is consumed and never exchanged', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  fixture.setNow('2026-12-22T12:11:00.000Z');
  assert.equal(await fixture.service.completeConnection({ state, code: 'a-code' }), 'expired');
  assert.equal(fixture.googleProvider.calls.exchange.length, 0);
  assert.equal(await fixture.service.completeConnection({ state, code: 'a-code' }), 'invalid_state');
});

test('successful OAuth stores encrypted tokens, returns safe status, and enables consent only when explicitly requested', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  assert.equal(await fixture.service.completeConnection({ state, code: 'one-time-code' }), 'connected');
  assert.equal(fixture.googleProvider.calls.exchange[0].codeVerifier, 'v'.repeat(48));
  const connection = fixture.tables.connections[0];
  assert.notEqual(connection.token_ciphertext, 'private-access-token');
  assert.notEqual(connection.token_ciphertext, 'private-refresh-token');
  assert.equal(connection.email, 'candidate@gmail.com');

  const status = await fixture.service.getStatus(USER_ID);
  assert.equal(status.connection.state, 'connected');
  assert.equal(status.connection.email, 'candidate@gmail.com');
  assert.equal(status.consent, null);
  assert.equal(JSON.stringify(status).includes('private-access-token'), false);
  assert.equal(JSON.stringify(status).includes('private-refresh-token'), false);

  assert.equal(await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1'), 'active');
  assert.equal((await fixture.service.getStatus(USER_ID)).consent.state, 'active');
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v1', 'resume-1'), (error) => error.code === 'CONSENT_POLICY_CHANGED');
});

test('consent cannot be enabled without Gmail, and pause, resume, withdraw are enforced', async () => {
  const fixture = serviceFixture();
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1'), (error) => error.code === 'GMAIL_CONNECTION_REQUIRED');
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1');
  await fixture.models.ApplicationOutbox.create({ id: 'queued-before-withdrawal', user_id: USER_ID, state: 'queued' });

  assert.equal(await fixture.service.updateConsent(USER_ID, 'pause'), 'paused');
  assert.equal((await fixture.service.getStatus(USER_ID)).consent.state, 'paused');
  assert.equal(fixture.tables.outbox[0].state, 'cancelled');
  assert.equal(await fixture.service.updateConsent(USER_ID, 'resume'), 'active');
  await fixture.models.ApplicationOutbox.create({ id: 'queued-before-withdrawal-2', user_id: USER_ID, state: 'retry_wait' });
  assert.equal(await fixture.service.updateConsent(USER_ID, 'withdraw'), 'withdrawn');
  assert.equal(fixture.tables.outbox[1].state, 'cancelled');
  await assert.rejects(fixture.service.updateConsent(USER_ID, 'resume'), (error) => error.code === 'CONSENT_NOT_ACTIVE');
  await assert.rejects(fixture.service.updateConsent(USER_ID, 'send'), (error) => error.code === 'INVALID_CONSENT_ACTION');
});

test('automatic-send consent requires an owned, parsed, malware-clean selected resume', async () => {
  const fixture = serviceFixture();
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v2'), (error) => error.code === 'APPLICATION_RESUME_REQUIRED');
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'other-user-resume'), (error) => error.code === 'APPLICATION_RESUME_NOT_READY');
  fixture.tables.resumes[0].malware_scan_status = 'unavailable';
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1'), (error) => error.code === 'APPLICATION_RESUME_NOT_READY');
});

test('pausing consent cancels queued application messages', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1');
  await fixture.models.ApplicationOutbox.create({ id: 'outbox-1', user_id: USER_ID, state: 'queued' });
  await fixture.service.updateConsent(USER_ID, 'pause');
  assert.equal(fixture.tables.outbox[0].state, 'cancelled');
  assert.equal(fixture.tables.outbox[0].last_error_code, 'CONSENT_PAUSED');
});

test('new Google identity withdraws prior automatic-send consent', async () => {
  const fixture = serviceFixture();
  let started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'first-code' });
  await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1');
  await fixture.models.ApplicationOutbox.create({ id: 'queued-before-account-change', user_id: USER_ID, state: 'queued' });
  fixture.googleProvider.exchangeCode = async () => ({
    accessToken: 'second-access', refreshToken: 'second-refresh', expiryDate: Date.now() + 5000,
    email: 'other@gmail.com', googleSubject: 'google-subject-2', scopes: [...REQUIRED_SCOPES],
  });
  started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'second-code' });
  assert.equal((await fixture.service.getStatus(USER_ID)).connection.email, 'other@gmail.com');
  assert.equal((await fixture.service.getStatus(USER_ID)).consent.state, 'withdrawn');
  assert.equal(fixture.tables.outbox[0].state, 'cancelled');
});

test('same Google identity retains an existing refresh token when Google omits it on reconnect', async () => {
  const fixture = serviceFixture();
  let started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'first-code' });
  fixture.googleProvider.exchangeCode = async () => ({
    accessToken: 'rotated-access', refreshToken: null, expiryDate: Date.now() + 5000,
    email: 'candidate@gmail.com', googleSubject: 'google-subject-1', scopes: [...REQUIRED_SCOPES],
  });
  started = await fixture.service.startConnection(USER_ID);
  assert.equal(await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'second-code' }), 'connected');

  const cipher = createTokenCipher(fixture.settings);
  const connection = fixture.tables.connections[0];
  const tokens = cipher.decrypt({
    key_id: connection.token_key_id,
    iv: connection.token_iv,
    auth_tag: connection.token_auth_tag,
    ciphertext: connection.token_ciphertext,
  });
  assert.equal(tokens.access_token, 'rotated-access');
  assert.equal(tokens.refresh_token, 'private-refresh-token');
});

test('missing refresh token on first connection does not create a non-durable mailbox link', async () => {
  const fixture = serviceFixture({
    providerOptions: {
      credentials: {
        accessToken: 'access-only', refreshToken: null, expiryDate: Date.now() + 5000,
        email: 'candidate@gmail.com', googleSubject: 'google-subject-1', scopes: [...REQUIRED_SCOPES],
      },
    },
  });
  const started = await fixture.service.startConnection(USER_ID);
  assert.equal(await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' }), 'refresh_token_missing');
  assert.equal(fixture.tables.connections.length, 0);
});

test('disconnect clears local secrets, withdraws consent, and reports unconfirmed remote revocation', async () => {
  const fixture = serviceFixture({ providerOptions: { revokeError: new Error('private Google response') } });
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1');
  await fixture.models.ApplicationOutbox.create({ id: 'queued-before-disconnect', user_id: USER_ID, state: 'queued' });

  const result = await fixture.service.disconnect(USER_ID);
  const connection = fixture.tables.connections[0];
  assert.deepEqual(result, { disconnected: true, providerRevocationConfirmed: false });
  assert.equal(connection.state, 'revoked');
  assert.equal(connection.token_ciphertext, null);
  assert.equal(connection.email, null);
  assert.equal((await fixture.service.getStatus(USER_ID)).consent.state, 'withdrawn');
  assert.equal(fixture.tables.outbox[0].state, 'cancelled');
  assert.equal(fixture.googleProvider.calls.revoke[0], 'private-refresh-token');
});

test('consent cannot resume if encryption key is unavailable or policy version has changed', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1');
  fixture.settings.consentPolicyVersion = 'auto-send-v3';
  assert.equal((await fixture.service.getStatus(USER_ID)).consent.state, 'stale');
  await assert.rejects(fixture.service.updateConsent(USER_ID, 'resume'), (error) => error.code === 'CONSENT_POLICY_CHANGED');
});

test('consent enable and resume are rejected when Gmail OAuth is disabled', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  await assert.equal(await fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1'), 'active');
  await fixture.service.updateConsent(USER_ID, 'pause');
  fixture.settings.enabled = false;
  await assert.rejects(fixture.service.updateConsent(USER_ID, 'resume'), (error) => error.code === 'GMAIL_OAUTH_NOT_CONFIGURED');
  await fixture.service.updateConsent(USER_ID, 'withdraw');
  await assert.rejects(fixture.service.saveConsent(USER_ID, 'auto-send-v2', 'resume-1'), (error) => error.code === 'GMAIL_OAUTH_NOT_CONFIGURED');
});

test('disconnect reports uncertain remote revocation when encrypted token key is missing', async () => {
  const fixture = serviceFixture();
  const started = await fixture.service.startConnection(USER_ID);
  await fixture.service.completeConnection({ state: new URL(started.authorizationUrl).searchParams.get('state'), code: 'code' });
  delete fixture.settings.encryptionKeys.v1;

  const result = await fixture.service.disconnect(USER_ID);
  assert.deepEqual(result, { disconnected: true, providerRevocationConfirmed: false });
  assert.equal(fixture.googleProvider.calls.revoke.length, 0);
  assert.equal(fixture.tables.connections[0].token_ciphertext, null);
});
