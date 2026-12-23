'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createDiscoveryDashboardController } = require('../src/modules/discovery/discovery-dashboard-controller');

function responseRecorder() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    set(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('dashboard controller rejects non-admin access before calling its service', async () => {
  let called = false;
  const controller = createDiscoveryDashboardController({
    adminEmail: 'admin@example.test',
    service: { getDashboard: async () => { called = true; return {}; } },
  });
  let nextError;
  await controller.dashboard({ auth: { user: { email: 'member@example.test' } }, query: {} }, responseRecorder(), (error) => { nextError = error; });
  assert.equal(nextError.status, 403);
  assert.equal(nextError.code, 'DISCOVERY_ADMIN_REQUIRED');
  assert.equal(called, false);
});

test('dashboard controller sends authenticated admin data with private no-store cache headers', async () => {
  const controller = createDiscoveryDashboardController({
    adminEmail: 'admin@example.test',
    service: { getDashboard: async (query) => ({ period: query.period || '7d' }) },
  });
  const response = responseRecorder();
  let nextError;
  await controller.dashboard({ auth: { user: { email: 'ADMIN@example.test' } }, query: { period: '7d' } }, response, (error) => { nextError = error; });
  assert.equal(nextError, undefined);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(response.body.data, { period: '7d' });
});
