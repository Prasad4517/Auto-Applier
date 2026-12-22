'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { Sequelize } = require('sequelize');
const migration = require('../src/migrations/20261223090000000-repair-source-less-job-observations');

test('source-less observation migration changes nullability without replacing foreign keys', async () => {
  const sql = [];
  const sequelize = new Sequelize('test', 'test', 'test', { dialect: 'mariadb', logging: false });
  sequelize.query = async (statement) => {
    sql.push(statement);
    return [[], []];
  };
  const queryInterface = sequelize.getQueryInterface();
  queryInterface.describeTable = async () => ({
    source_id: { allowNull: false },
    source_url: { allowNull: false },
  });

  try {
    await migration.up(queryInterface, Sequelize);
    assert.equal(sql.length, 2);
    assert.match(sql[0], /CHANGE `source_id` `source_id` .* NULL/i);
    assert.match(sql[1], /CHANGE `source_url` `source_url` .* NULL/i);
    assert.ok(sql.every((statement) => !/ADD FOREIGN KEY/i.test(statement)));
  } finally {
    await sequelize.close();
  }
});

test('source-less observation migration is a no-op when the columns are already nullable', async () => {
  let statements = 0;
  const sequelize = new Sequelize('test', 'test', 'test', { dialect: 'mariadb', logging: false });
  sequelize.query = async () => {
    statements += 1;
    return [[], []];
  };
  const queryInterface = sequelize.getQueryInterface();
  queryInterface.describeTable = async () => ({
    source_id: { allowNull: true },
    source_url: { allowNull: true },
  });

  try {
    await migration.up(queryInterface, Sequelize);
    assert.equal(statements, 0);
  } finally {
    await sequelize.close();
  }
});

test('source-less observation migration refuses rollback when nullable observations exist', async () => {
  let changedColumns = 0;
  const sequelize = new Sequelize('test', 'test', 'test', { dialect: 'mariadb', logging: false });
  sequelize.query = async () => [[{ count: 1 }], []];
  const queryInterface = sequelize.getQueryInterface();
  const changeColumn = queryInterface.changeColumn.bind(queryInterface);
  queryInterface.changeColumn = async (...args) => {
    changedColumns += 1;
    return changeColumn(...args);
  };

  try {
    await assert.rejects(migration.down(queryInterface, Sequelize), /source-less observations exist/);
    assert.equal(changedColumns, 0);
  } finally {
    await sequelize.close();
  }
});
