'use strict';

async function tableExists(queryInterface, tableName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => {
    const name = typeof table === 'string' ? table : table?.tableName;
    return typeof name === 'string' && name.toLowerCase() === tableName.toLowerCase();
  });
}

async function addColumnIfMissing(queryInterface, tableName, columnName, definition) {
  const columns = await queryInterface.describeTable(tableName);
  if (!columns[columnName]) await queryInterface.addColumn(tableName, columnName, definition);
}

async function removeColumnIfPresent(queryInterface, tableName, columnName) {
  if (!(await tableExists(queryInterface, tableName))) return;
  const columns = await queryInterface.describeTable(tableName);
  if (columns[columnName]) await queryInterface.removeColumn(tableName, columnName);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    if (!(await tableExists(queryInterface, 'user_profiles'))) {
      throw new Error('Apply the Auto-Applier core tables migration before this migration. Missing required table: user_profiles.');
    }
    await addColumnIfMissing(queryInterface, 'user_profiles', 'linkedin_url', {
      type: Sequelize.STRING(1000),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'user_profiles', 'github_url', {
      type: Sequelize.STRING(1000),
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await removeColumnIfPresent(queryInterface, 'user_profiles', 'github_url');
    await removeColumnIfPresent(queryInterface, 'user_profiles', 'linkedin_url');
  },
};
