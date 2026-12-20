'use strict';

const { Sequelize } = require('sequelize');
const { getDatabaseSettings } = require('./database-settings');

const settings = getDatabaseSettings();
const sequelize = new Sequelize(
  settings.database,
  settings.username,
  settings.password,
  {
    host: settings.host,
    port: settings.port,
    dialect: settings.dialect,
    dialectOptions: settings.dialectOptions,
    pool: settings.pool,
    timezone: settings.timezone,
    define: settings.define,
    logging: settings.logging,
  },
);

module.exports = sequelize;
