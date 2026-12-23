'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { Sequelize } = require('sequelize');
const { DISCOVERY_RUN_METRIC_FIELDS } = require('../src/constants/discovery-constants');
const migration = require('../src/migrations/20261223110000000-add-discovery-run-metrics');

test('discovery run metrics migration adds nullable fields for legacy records and bounded query indexes', async () => {
  const additions = [];
  const indexes = [];
  const removals = [];
  const queryInterface = {
    describeTable: async () => Object.fromEntries(['id', 'run_type', 'status', 'started_at', 'finished_at'].map((name) => [name, {}])),
    showIndex: async () => [],
    addColumn: async (_table, name, definition) => additions.push({ name, definition }),
    addIndex: async (_table, fields, options) => indexes.push({ fields, options }),
    removeIndex: async (_table, name) => removals.push({ type: 'index', name }),
    removeColumn: async (_table, name) => removals.push({ type: 'column', name }),
  };

  await migration.up(queryInterface, Sequelize);

  const expectedColumns = [
    'provider', 'source_id', 'queries_executed', 'results_returned', 'unique_jobs_discovered',
    'verified_jobs', 'fresh_jobs', 'email_application_jobs', 'portal_application_jobs',
    'walkin_drives', 'duplicate_candidates', 'rejected_results', 'provider_failures',
    'credits_consumed', 'duration_ms',
  ];
  assert.deepEqual(additions.map(({ name }) => name).sort(), expectedColumns.sort());
  for (const { name, definition } of additions) {
    if (name === 'provider' || name === 'source_id') {
      assert.equal(definition.allowNull, true, `${name} must remain unknown for legacy runs`);
    }
    if (name !== 'provider' && name !== 'source_id') {
      assert.equal(definition.allowNull, true, `${name} must remain unknown for legacy runs`);
      assert.equal(definition.defaultValue, undefined, `${name} must not fabricate historical zeroes`);
    }
  }
  assert.deepEqual(indexes.map(({ options }) => options.name), [
    'discovery_runs_provider_started_idx',
    'discovery_runs_source_started_idx',
  ]);

  const existingColumns = Object.fromEntries(additions.map(({ name }) => [name, {}]));
  queryInterface.describeTable = async () => existingColumns;
  queryInterface.showIndex = async () => indexes.map(({ options }) => ({ name: options.name }));
  await migration.down(queryInterface, Sequelize);
  assert.equal(removals.filter((item) => item.type === 'index').length, 2);
  assert.equal(removals.filter((item) => item.type === 'column').length, additions.length);
});

test('discovery run metrics migration is idempotent for columns and indexes', async () => {
  const names = [
    'provider', 'source_id', ...DISCOVERY_RUN_METRIC_FIELDS,
  ];
  const additions = [];
  const indexes = [
    { name: 'discovery_runs_provider_started_idx' },
    { name: 'discovery_runs_source_started_idx' },
  ];
  const queryInterface = {
    describeTable: async () => Object.fromEntries([...new Set(names)].map((name) => [name, {}])),
    showIndex: async () => indexes,
    addColumn: async (_table, name) => additions.push(name),
    addIndex: async (_table, _fields, options) => indexes.push({ name: options.name }),
  };

  await migration.up(queryInterface, Sequelize);
  assert.deepEqual(additions, []);
  assert.deepEqual(indexes.map((index) => index.name), [
    'discovery_runs_provider_started_idx',
    'discovery_runs_source_started_idx',
  ]);
});
