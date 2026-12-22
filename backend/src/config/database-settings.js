'use strict';

const path = require('node:path');
const dotenv = require('dotenv');
const { DISCOVERY_ENABLED } = require('../constants/discovery-constants');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const VALID_ENVIRONMENTS = new Set(['development', 'test', 'production']);

function integerFromEnv(name, fallback, minimum, maximum) {
  const rawValue = process.env[name];
  const value = rawValue === undefined || rawValue === '' ? fallback : Number(rawValue);

  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }

  return value;
}

function getDatabaseSettings() {
  const environment = process.env.NODE_ENV || 'development';
  if (!VALID_ENVIRONMENTS.has(environment)) {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  if (environment === 'production') {
    const requiredVariables = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
    const missingVariables = requiredVariables.filter((name) => !process.env[name]);
    if (missingVariables.length > 0) {
      throw new Error(`Missing required production database settings: ${missingVariables.join(', ')}.`);
    }
  }

  const dialect = process.env.DB_DIALECT || 'mariadb';
  if (dialect !== 'mariadb') {
    throw new Error('DB_DIALECT must be mariadb.');
  }

  const database = process.env.DB_NAME || 'auto_applier';
  const username = process.env.DB_USER || 'root';
  if (!database.trim() || !username.trim()) {
    throw new Error('DB_NAME and DB_USER must not be empty.');
  }

  const pool = {
    max: integerFromEnv('DB_POOL_MAX', 10, 1, 100),
    min: integerFromEnv('DB_POOL_MIN', 0, 0, 100),
    acquire: integerFromEnv('DB_POOL_ACQUIRE', 30000, 1, 300000),
    idle: integerFromEnv('DB_POOL_IDLE', 10000, 0, 300000),
  };
  if (pool.min > pool.max) {
    throw new Error('DB_POOL_MIN must not be greater than DB_POOL_MAX.');
  }
  if (DISCOVERY_ENABLED && pool.max < 2) {
    throw new Error('DB_POOL_MAX must be at least 2 while discovery is enabled because discovery holds a MariaDB advisory lock during the run.');
  }

  return {
    environment,
    database,
    username,
    password: process.env.DB_PASSWORD || '',
    host: process.env.DB_HOST || 'localhost',
    port: integerFromEnv('DB_PORT', 3306, 1, 65535),
    dialect,
    dialectOptions: {
      charset: 'utf8mb4',
      connectTimeout: integerFromEnv('DB_CONNECT_TIMEOUT', 10000, 1, 300000),
    },
    pool,
    timezone: '+00:00',
    define: {
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
      timestamps: true,
      underscored: true,
    },
    // Query text can contain email addresses and other user input. Keep it off unless
    // a developer explicitly opts in locally for a short debugging session.
    logging: environment !== 'production' && process.env.DB_LOGGING === 'true' ? console.log : false,
  };
}

module.exports = { getDatabaseSettings };
