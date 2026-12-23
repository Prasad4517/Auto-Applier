'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { Sequelize } = require('sequelize');
const migration = require('../src/migrations/20261224110000000-add-discovery-query-quality-metrics');

test('query quality migration preserves legacy run metrics as unknown and adds privacy-safe indexed tables', async () => {
  const runColumns = Object.fromEntries(['id', 'status', 'started_at'].map((name) => [name, {}]));
  const tables = ['discovery_runs', 'discovery_search_results'];
  const indexes = new Map();
  const addedColumns = [];
  const createdTables = [];
  const addedIndexes = [];
  const removedColumns = [];
  const droppedTables = [];
  const queryInterface = {
    describeTable: async (table) => table === 'discovery_runs' ? runColumns : {},
    showAllTables: async () => [...tables],
    addColumn: async (_table, name, definition) => { addedColumns.push({ name, definition }); runColumns[name] = {}; },
    createTable: async (name, columns) => { createdTables.push({ name, columns }); tables.push(name); },
    showIndex: async (table) => indexes.get(table) || [],
    addIndex: async (table, fields, options) => {
      addedIndexes.push({ table, fields, options });
      indexes.set(table, [...(indexes.get(table) || []), { name: options.name }]);
    },
    dropTable: async (name) => { droppedTables.push(name); tables.splice(tables.indexOf(name), 1); },
    removeColumn: async (_table, name) => { removedColumns.push(name); delete runColumns[name]; },
  };

  await migration.up(queryInterface, Sequelize);

  assert.ok(addedColumns.length > 0);
  assert.ok(addedColumns.every(({ definition }) => definition.allowNull === true));
  assert.deepEqual(createdTables.map((table) => table.name).sort(), ['discovery_query_metrics', 'discovery_search_result_queries']);
  const metricColumns = createdTables.find((table) => table.name === 'discovery_query_metrics').columns;
  assert.equal(metricColumns.run_id.allowNull, false);
  assert.equal(metricColumns.query_hash.allowNull, false);
  assert.equal(metricColumns.cohort_hash.allowNull, false);
  assert.equal(Object.hasOwn(metricColumns, 'query_text'), false);
  assert.ok(addedIndexes.some(({ options }) => options.name === 'discovery_query_metrics_run_group_uq' && options.unique));
  assert.ok(addedIndexes.some(({ options }) => options.name === 'discovery_search_result_query_group_uq' && options.unique));

  await migration.up(queryInterface, Sequelize);
  assert.equal(addedColumns.length, Object.keys(runColumns).length - 3);
  assert.equal(createdTables.length, 2);

  await migration.down(queryInterface, Sequelize);
  assert.deepEqual(droppedTables.sort(), ['discovery_query_metrics', 'discovery_search_result_queries'].sort());
  assert.equal(removedColumns.length, addedColumns.length);
});
