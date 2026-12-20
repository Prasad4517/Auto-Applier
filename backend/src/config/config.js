'use strict';

const { getDatabaseSettings } = require('./database-settings');

function cliConfig() {
  const settings = getDatabaseSettings();
  return {
    username: settings.username,
    password: settings.password,
    database: settings.database,
    host: settings.host,
    port: settings.port,
    dialect: settings.dialect,
    dialectOptions: settings.dialectOptions,
    pool: settings.pool,
    timezone: settings.timezone,
    define: settings.define,
    logging: settings.logging,
  };
}

module.exports = {
  development: cliConfig(),
  test: cliConfig(),
  production: cliConfig(),
};
