'use strict';

async function hasColumn(queryInterface, tableName, columnName) {
  const columns = await queryInterface.describeTable(tableName);
  return Boolean(columns[columnName]);
}

async function addColumnIfMissing(queryInterface, tableName, columnName, definition) {
  if (!(await hasColumn(queryInterface, tableName, columnName))) {
    await queryInterface.addColumn(tableName, columnName, definition);
  }
}

async function removeColumnIfPresent(queryInterface, tableName, columnName) {
  if (await hasColumn(queryInterface, tableName, columnName)) {
    await queryInterface.removeColumn(tableName, columnName);
  }
}

async function hasIndex(queryInterface, tableName, indexName) {
  const indexes = await queryInterface.showIndex(tableName);
  return indexes.some((index) => index.name === indexName);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await queryInterface.showAllTables();
    // Sequelize's MariaDB adapter returns `{ tableName, schema }` objects here,
    // while other dialects may return plain table-name strings.
    const tableNames = new Set(tables.map((table) => {
      const tableName = typeof table === 'string' ? table : table?.tableName;
      return typeof tableName === 'string' ? tableName.toLowerCase() : null;
    }).filter(Boolean));
    const missingTables = ['resumes', 'user_profiles'].filter((tableName) => !tableNames.has(tableName));
    if (missingTables.length > 0) {
      throw new Error(`Apply the Auto-Applier core tables migration before this migration. Missing required tables: ${missingTables.join(', ')}.`);
    }

    await queryInterface.changeColumn('resumes', 'parsing_status', {
      type: Sequelize.ENUM('pending', 'processing', 'review_required', 'completed', 'failed'),
      allowNull: false,
      defaultValue: 'pending',
    });
    await addColumnIfMissing(queryInterface, 'resumes', 'processing_attempts', {
      type: Sequelize.SMALLINT.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
    });
    await addColumnIfMissing(queryInterface, 'resumes', 'processing_started_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'resumes', 'next_attempt_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'resumes', 'processing_error_code', {
      type: Sequelize.STRING(64),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'resumes', 'malware_scan_status', {
      type: Sequelize.ENUM('pending', 'clean', 'infected', 'unavailable'),
      allowNull: false,
      defaultValue: 'pending',
    });
    if (!(await hasIndex(queryInterface, 'resumes', 'resumes_status_retry_idx'))) {
      await queryInterface.addIndex('resumes', ['parsing_status', 'next_attempt_at', 'processing_started_at'], {
        name: 'resumes_status_retry_idx',
      });
    }

    await addColumnIfMissing(queryInterface, 'user_profiles', 'full_name', {
      type: Sequelize.STRING(100),
      allowNull: true,
    });
    // The original default of zero could not distinguish a fresher from an unknown value.
    await queryInterface.sequelize.query(
      'UPDATE `user_profiles` SET `total_experience_months` = NULL WHERE `total_experience_months` = 0',
    );
    await queryInterface.changeColumn('user_profiles', 'total_experience_months', {
      type: Sequelize.INTEGER.UNSIGNED,
      allowNull: true,
      defaultValue: null,
    });
    await addColumnIfMissing(queryInterface, 'user_profiles', 'full_time_experience_months', {
      type: Sequelize.INTEGER.UNSIGNED,
      allowNull: true,
      defaultValue: null,
    });
    await addColumnIfMissing(queryInterface, 'user_profiles', 'internship_experience_months', {
      type: Sequelize.INTEGER.UNSIGNED,
      allowNull: true,
      defaultValue: null,
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(
      "UPDATE `resumes` SET `parsing_status` = 'failed' WHERE `parsing_status` = 'review_required'",
    );
    if (await hasIndex(queryInterface, 'resumes', 'resumes_status_retry_idx')) {
      await queryInterface.removeIndex('resumes', 'resumes_status_retry_idx');
    }
    await removeColumnIfPresent(queryInterface, 'resumes', 'malware_scan_status');
    await removeColumnIfPresent(queryInterface, 'resumes', 'processing_error_code');
    await removeColumnIfPresent(queryInterface, 'resumes', 'next_attempt_at');
    await removeColumnIfPresent(queryInterface, 'resumes', 'processing_started_at');
    await removeColumnIfPresent(queryInterface, 'resumes', 'processing_attempts');
    await queryInterface.changeColumn('resumes', 'parsing_status', {
      type: Sequelize.ENUM('pending', 'processing', 'completed', 'failed'),
      allowNull: false,
      defaultValue: 'pending',
    });

    await removeColumnIfPresent(queryInterface, 'user_profiles', 'internship_experience_months');
    await removeColumnIfPresent(queryInterface, 'user_profiles', 'full_time_experience_months');
    await removeColumnIfPresent(queryInterface, 'user_profiles', 'full_name');
    await queryInterface.changeColumn('user_profiles', 'total_experience_months', {
      type: Sequelize.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
    });
    await queryInterface.sequelize.query(
      'UPDATE `user_profiles` SET `total_experience_months` = 0 WHERE `total_experience_months` IS NULL',
    );
  },
};
