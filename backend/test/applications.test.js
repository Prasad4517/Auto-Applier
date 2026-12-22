'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { Op } = require('sequelize');
const { classifySendError, createGoogleOAuthProvider } = require('../src/modules/mailbox/google-oauth-provider');
const { createTokenCipher } = require('../src/modules/mailbox/token-cipher');
const { evaluateCandidate } = require('../src/modules/applications/application-eligibility');
const { createApplicationService } = require('../src/modules/applications/application-service');
const { buildApplicationSnapshot, buildRawGmailMessage } = require('../src/modules/applications/message-builder');

const USER_ID = 'candidate-1';
const RESUME_ID = 'resume-1';
const JOB_ID = 'job-1';
const NOW = new Date('2026-12-22T12:00:00.000Z');
const APP_KEY = Buffer.alloc(32, 19);
const APP_SETTINGS = {
  enabled: true,
  minMatchScore: 70,
  maxAttachmentBytes: 15 * 1024 * 1024,
  freshHours: 48,
  usersPerCycle: 50,
  jobsPerUserCycle: 100,
  maxAttempts: 4,
  leaseMs: 120000,
};
const MAIL_SETTINGS = {
  enabled: true,
  configured: true,
  encryptionKeys: { v1: APP_KEY },
  activeEncryptionKeyId: 'v1',
  sendScope: 'https://www.googleapis.com/auth/gmail.send',
  consentPolicyVersion: 'auto-send-v2',
  dailySendCap: 10,
  weeklySendCap: 40,
};

function matches(record, where) {
  if (!where) return true;
  return Reflect.ownKeys(where).every((key) => {
    const expected = where[key];
    if (key === Op.or) return expected.some((condition) => matches(record, condition));
    if (key === Op.and) return expected.every((condition) => matches(record, condition));
    const actual = record?.[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
      if (Op.in in expected) return expected[Op.in].includes(actual);
      if (Op.ne in expected) return actual !== expected[Op.ne];
      if (Op.gte in expected) return new Date(actual).getTime() >= new Date(expected[Op.gte]).getTime();
      if (Op.lte in expected) return new Date(actual).getTime() <= new Date(expected[Op.lte]).getTime();
    }
    return actual === expected;
  });
}

function createMemoryModels(seed) {
  const tables = Object.fromEntries(Object.entries(seed).map(([name, records]) => [name, []]));
  function makeRow(table, values) {
    const item = { ...values };
    Object.defineProperties(item, {
      get: { enumerable: false, value: () => ({ ...item }) },
      toJSON: { enumerable: false, value: () => ({ ...item }) },
      update: { enumerable: false, value: async (next) => { Object.assign(item, next); return item; } },
      destroy: { enumerable: false, value: async () => { const index = table.indexOf(item); if (index >= 0) table.splice(index, 1); } },
    });
    return item;
  }
  function model(table) {
    return {
      async create(values) { const item = makeRow(table, { ...values, id: values.id || crypto.randomUUID() }); table.push(item); return item; },
      async findOne({ where, order } = {}) {
        const found = table.filter((item) => matches(item, where));
        if (order?.length) found.sort((left, right) => new Date(right[order[0][0]]) - new Date(left[order[0][0]]));
        return found[0] || null;
      },
      async findAll({ where, order, limit, include } = {}) {
        let found = table.filter((item) => matches(item, where));
        if (order?.length) {
          const [field, direction] = order[0];
          found = [...found].sort((left, right) => {
            const compared = new Date(left[field] || 0) - new Date(right[field] || 0);
            return direction === 'DESC' ? -compared : compared;
          });
        }
        if (Number.isInteger(limit)) found = found.slice(0, limit);
        if (include && include[0]?.as === 'job') {
          return found.map((item) => {
            const result = { ...item.toJSON(), job: tables.Job.find((job) => job.id === item.job_id) || null };
            Object.defineProperty(result, 'toJSON', { enumerable: false, value: () => ({ ...result }) });
            return result;
          });
        }
        return found;
      },
      async findByPk(id) { return table.find((item) => item.id === id) || null; },
      async count({ where } = {}) { return table.filter((item) => matches(item, where)).length; },
      async update(values, { where } = {}) {
        const found = table.filter((item) => matches(item, where));
        for (const item of found) Object.assign(item, values);
        return [found.length];
      },
    };
  }

  for (const [name, records] of Object.entries(seed)) {
    for (const record of records) tables[name].push(makeRow(tables[name], record));
  }
  const models = Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, model(table)]));
  models.sequelize = { async transaction(callback) { return callback({ LOCK: { UPDATE: 'UPDATE' } }); } };
  return { models, tables };
}

function makeFixtures({ consentState = 'active', jobOverrides = {}, provider } = {}) {
  const emailEvidence = {
    value: 'hr@acme.example',
    evidence: 'Email resumes to hr@acme.example for this opening.',
    source_url: 'https://careers.acme.example/jobs/java-dev',
  };
  const user = { id: USER_ID, status: 'active', email_verified_at: NOW };
  const profile = {
    id: 'profile-1', user_id: USER_ID, full_name: 'Asha Candidate', current_job_title: 'Java Developer',
    total_experience_months: 24, skills: ['Java', 'Spring Boot'], summary: 'Builds backend APIs.',
    phone: '+91 90000 00000', current_location: 'Pune', linkedin_url: null, github_url: null,
  };
  const resume = {
    id: RESUME_ID, user_id: USER_ID, original_filename: 'Asha Resume.pdf', file_type: 'pdf', file_size: 1024,
    parsing_status: 'completed', malware_scan_status: 'clean', storage_key: 'resume-key',
  };
  const job = {
    id: JOB_ID, title: 'Java Developer', company_name: 'Acme', hr_email: 'hr@acme.example',
    source_url: 'https://careers.acme.example/jobs/java-dev', source_name: 'Acme Careers', source_job_id: 'java-dev',
    email_application_evidence: 'Email your resume to hr@acme.example for this position.',
    field_evidence: { hr_email: emailEvidence }, application_method: 'email', application_url: null,
    verification_status: 'verified_from_source', risk_status: 'clear', risk_flags: [], job_status: 'active',
    posted_at: new Date(NOW.getTime() - 60 * 60 * 1000), posted_at_precision: 'timestamp', last_verified_at: NOW,
    application_deadline: null, required_skills: ['Java', 'Spring Boot'], preferred_skills: [],
    experience_min_months: null, experience_max_months: null,
    ...jobOverrides,
  };
  const cipher = createTokenCipher(MAIL_SETTINGS);
  const envelope = cipher.encrypt({ access_token: 'access-secret', refresh_token: 'refresh-secret' });
  const consent = { id: 'consent-1', user_id: USER_ID, policy_version: 'auto-send-v2', selected_resume_id: RESUME_ID, state: consentState };
  const connection = {
    id: 'gmail-1', user_id: USER_ID, state: 'connected', email: 'asha@gmail.example', google_subject: 'subject-1',
    scopes: [MAIL_SETTINGS.sendScope], token_expires_at: new Date(NOW.getTime() + 3600000), ...{
      token_ciphertext: envelope.ciphertext, token_iv: envelope.iv, token_auth_tag: envelope.auth_tag, token_key_id: envelope.key_id,
    },
  };
  const { models, tables } = createMemoryModels({
    User: [user], UserProfile: [profile], Resume: [resume], Job: [job], AutomaticSendConsent: [consent],
    GmailConnection: [connection], Application: [], ApplicationOutbox: [], JobDuplicateCandidate: [],
  });
  const resumeBytes = Buffer.from('synthetic resume contents');
  const calls = { sends: [] };
  const googleProvider = provider || {
    async sendRawMessage(credentials, raw) {
      calls.sends.push({ credentials, raw });
      return { messageId: 'gmail-message-1', accessToken: 'rotated-access', refreshToken: 'refresh-secret', expiryDate: NOW.getTime() + 3600000 };
    },
  };
  const service = createApplicationService({
    settings: APP_SETTINGS,
    googleMailSettings: MAIL_SETTINGS,
    models,
    googleProvider,
    now: () => new Date(NOW),
    readResume: async () => resumeBytes,
  });
  return { service, models, tables, calls, user, profile, resume, job, consent, connection, resumeBytes };
}

test('application MIME is personalized from profile facts and attaches the selected resume', () => {
  const { profile, resume, job } = makeFixtures();
  const snapshot = buildApplicationSnapshot({
    user: { id: USER_ID, connected_email: 'asha@gmail.example' }, profile, resume, job,
    match: { match_score: 100, matched_skills: ['Java', 'Spring Boot'] }, now: NOW,
  });
  assert.equal(snapshot.to, 'hr@acme.example');
  assert.match(snapshot.text, /Java, Spring Boot/);
  assert.equal(snapshot.attachmentFilename, 'Asha_Resume.pdf');
  const raw = buildRawGmailMessage(snapshot, Buffer.from('resume bytes'));
  assert.match(raw, /^[A-Za-z0-9_-]+$/);
  const decoded = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(decoded, /Content-Disposition: attachment; filename="Asha_Resume.pdf"/);
  const encodedSubject = decoded.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=/m)?.[1];
  assert.equal(Buffer.from(encodedSubject, 'base64').toString('utf8'), 'Application for Java Developer at Acme');
});

test('candidate eligibility blocks portal jobs, stale jobs, risky records, and unverified HR addresses', () => {
  const fixture = makeFixtures();
  const match = { eligibility_status: 'eligible', match_score: 100 };
  const input = { user: fixture.user, profile: fixture.profile, job: fixture.job, resume: fixture.resume, match, now: NOW, settings: APP_SETTINGS };
  assert.equal(evaluateCandidate(input).eligible, true);
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, application_method: 'website' } }).failures.includes('NOT_EMAIL_APPLICATION'));
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, posted_at: new Date(NOW.getTime() - 49 * 3600000) } }).failures.includes('JOB_NOT_FRESH'));
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, risk_flags: ['possible_fee'] } }).failures.includes('JOB_RISK_REVIEW_REQUIRED'));
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, field_evidence: null } }).failures.includes('HR_EMAIL_NOT_SOURCE_VERIFIED'));
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, email_application_evidence: 'Contact hr@acme.example for general questions.' } }).failures.includes('HR_EMAIL_NOT_SOURCE_VERIFIED'));
  assert.ok(evaluateCandidate({ ...input, job: { ...fixture.job, field_evidence: { hr_email: { ...fixture.job.field_evidence.hr_email, source_url: 'https://lookalike.example/fake' } } } }).failures.includes('HR_EMAIL_NOT_SOURCE_VERIFIED'));
});

test('reconciliation queues a durable encrypted application and processOne records Gmail acceptance', async () => {
  const fixture = makeFixtures();
  assert.equal(await fixture.service.reconcileUser(USER_ID), 1);
  assert.equal(fixture.tables.Application.length, 1);
  assert.equal(fixture.tables.ApplicationOutbox.length, 1);
  const queued = fixture.tables.ApplicationOutbox[0];
  assert.equal(queued.state, 'queued');
  assert.equal(queued.snapshot_ciphertext.includes('hr@acme.example'), false);
  assert.equal(await fixture.service.processOne().then((result) => result.state), 'sent');
  assert.equal(fixture.calls.sends.length, 1);
  assert.equal(fixture.tables.ApplicationOutbox[0].state, 'sent');
  assert.equal(fixture.tables.Application[0].status, 'applied');
  assert.equal(fixture.tables.Application[0].applied_at.getTime(), NOW.getTime());
  const listed = await fixture.service.listApplications(USER_ID);
  assert.equal(listed[0].delivery.state, 'sent');
  assert.equal(listed[0].delivery.message.to, 'hr@acme.example');
  assert.equal(listed[0].draft_body, null);
});

test('paused consent cancels queued work before Gmail is called', async () => {
  const fixture = makeFixtures();
  await fixture.service.reconcileUser(USER_ID);
  fixture.tables.AutomaticSendConsent[0].state = 'paused';
  assert.equal((await fixture.service.processOne()).state, 'idle');
  assert.equal(fixture.calls.sends.length, 0);
  assert.equal(fixture.tables.ApplicationOutbox[0].state, 'cancelled');
});

test('ambiguous Gmail errors are never retried automatically', async () => {
  const fixture = makeFixtures({ provider: { async sendRawMessage() { const error = new Error('timeout'); error.ambiguous = true; error.code = 'GMAIL_DELIVERY_UNKNOWN'; throw error; } } });
  await fixture.service.reconcileUser(USER_ID);
  assert.equal((await fixture.service.processOne()).state, 'delivery_unknown');
  assert.equal(fixture.tables.ApplicationOutbox[0].state, 'delivery_unknown');
  assert.equal(fixture.tables.ApplicationOutbox[0].attempt_count, 1);
  assert.equal((await fixture.service.processOne()).state, 'idle');
});

test('explicit Gmail rate limits receive bounded retries, and other failures are terminal', async () => {
  const limited = makeFixtures({ provider: { async sendRawMessage() { const error = new Error('rate limit'); error.retryable = true; error.code = 'GMAIL_RATE_LIMITED'; error.retryAfterMs = 1000; throw error; } } });
  await limited.service.reconcileUser(USER_ID);
  assert.equal((await limited.service.processOne()).state, 'retry_wait');
  assert.equal(limited.tables.ApplicationOutbox[0].state, 'retry_wait');
  assert.equal(limited.tables.ApplicationOutbox[0].attempt_count, 1);

  const rejected = makeFixtures({ provider: { async sendRawMessage() { const error = new Error('rejected'); error.code = 'GMAIL_PROVIDER_REJECTED'; throw error; } } });
  await rejected.service.reconcileUser(USER_ID);
  assert.equal((await rejected.service.processOne()).state, 'failed');
  assert.equal(rejected.tables.ApplicationOutbox[0].state, 'failed');
});

test('Google API send errors distinguish rate limits, revoked authorization, and ambiguous responses', () => {
  assert.equal(classifySendError({ response: { status: 429 } }).retryable, true);
  assert.equal(classifySendError({ response: { status: 403, data: { error: { errors: [{ reason: 'rateLimitExceeded' }] } } } }).retryable, true);
  assert.equal(classifySendError({ response: { status: 401 } }).requiresReconnect, true);
  assert.equal(classifySendError({ response: { status: 503 } }).ambiguous, true);
  assert.equal(classifySendError({ response: { status: 400 } }).ambiguous, false);
});

test('Google send provider posts the MIME payload to the send-only Gmail API', async () => {
  const requests = [];
  class FakeOAuthClient {
    constructor() { this.credentials = {}; }
    setCredentials(credentials) { this.credentials = credentials; }
    async request(options) { requests.push(options); return { data: { id: 'gmail-api-id' } }; }
  }
  const provider = createGoogleOAuthProvider({
    settings: { clientId: 'client-id', clientSecret: 'client-secret', redirectUri: 'https://app.example/callback' },
    OAuth2ClientClass: FakeOAuthClient,
  });
  const result = await provider.sendRawMessage({ accessToken: 'access', refreshToken: 'refresh', expiryDate: NOW.getTime() }, 'raw-message');
  assert.equal(requests[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.deepEqual(requests[0].data, { raw: 'raw-message' });
  assert.equal(result.messageId, 'gmail-api-id');
});
