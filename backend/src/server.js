'use strict';

require('./config/database-settings');

const app = require('./app');
const { sequelize } = require('./models');
const port = Number(process.env.PORT || 5000);

if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

function describeConnectionFailure(error) {
  const code = error && (error.original?.code || error.parent?.code || error.code);
  switch (code) {
    case 'ECONNREFUSED':
      return 'MariaDB refused the connection. Check that the service is running and DB_HOST/DB_PORT are correct.';
    case 'ER_ACCESS_DENIED_ERROR':
      return 'MariaDB rejected the configured credentials. Check DB_USER and DB_PASSWORD.';
    case 'ER_BAD_DB_ERROR':
      return 'The configured database does not exist or is not accessible. Check DB_NAME.';
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return 'The MariaDB connection timed out. Check the server and DB_CONNECT_TIMEOUT.';
    default:
      return 'Could not connect to MariaDB. Check the database settings and server logs.';
  }
}

async function start() {
  try {
    await sequelize.authenticate();
  } catch (error) {
    console.error(`Database startup failed: ${describeConnectionFailure(error)}`);
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
    return null;
  }

  console.info('MariaDB connection established.');
  const server = app.listen(port, () => {
    console.info(`Auto-Applier API listening on port ${port}.`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`${signal} received; closing the HTTP server and database connection.`);

    server.close(async (error) => {
      if (error) {
        console.error('HTTP server shutdown failed.');
        process.exitCode = 1;
      }

      try {
        await sequelize.close();
      } catch (closeError) {
        console.error('Database connection shutdown failed.');
        process.exitCode = 1;
      }
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

if (require.main === module) {
  start().catch(async (error) => {
    console.error(`Application startup failed: ${error.name || 'UnknownError'}.`);
    await sequelize.close().catch(() => {});
    process.exitCode = 1;
  });
}

module.exports = { start };
