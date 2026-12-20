'use strict';

const fs = require('node:fs');
const path = require('node:path');

const migrationsDirectory = path.resolve(__dirname, '../src/migrations');

function readMigrationName(args) {
  const nameFlag = args.findIndex((argument) => argument === '--name');
  const inlineName = args.find((argument) => argument.startsWith('--name='));
  const value = nameFlag >= 0 ? args[nameFlag + 1] : inlineName?.slice('--name='.length);

  if (!value) {
    throw new Error('Provide a migration name with --name, for example --name create-users.');
  }

  const name = value.trim().replace(/[\s_]+/g, '-').toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error('Migration names may contain letters, numbers, and single hyphens only.');
  }

  return name;
}

function timestampFor(milliseconds) {
  return new Date(milliseconds).toISOString().replace(/[-:T.Z]/g, '').slice(0, 17);
}

function migrationTemplate() {
  return `'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Apply this migration's schema change here.
  },

  async down(queryInterface, Sequelize) {
    // Reverse this migration's schema change here.
  },
};
`;
}

function createMigration(name) {
  fs.mkdirSync(migrationsDirectory, { recursive: true });
  const existingTimestamps = new Set(
    fs.readdirSync(migrationsDirectory)
      .map((fileName) => fileName.match(/^(\d{17})-/)?.[1])
      .filter(Boolean),
  );

  let milliseconds = Date.now();
  while (true) {
    const timestamp = timestampFor(milliseconds);
    milliseconds += 1;
    if (existingTimestamps.has(timestamp)) continue;

    const reservationPath = path.join(migrationsDirectory, `.${timestamp}.reserve`);
    let reservation;
    try {
      reservation = fs.openSync(reservationPath, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }

    const migrationPath = path.join(migrationsDirectory, `${timestamp}-${name}.js`);
    try {
      fs.writeFileSync(migrationPath, migrationTemplate(), { flag: 'wx' });
      return migrationPath;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      existingTimestamps.add(timestamp);
    } finally {
      fs.closeSync(reservation);
      fs.rmSync(reservationPath, { force: true });
    }
  }
}

try {
  const name = readMigrationName(process.argv.slice(2));
  const migrationPath = createMigration(name);
  console.info(`New migration was created at ${migrationPath}.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
