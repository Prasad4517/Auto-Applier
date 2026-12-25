'use strict';

async function hasColumn(queryInterface, tableName, columnName) {
  const columns = await queryInterface.describeTable(tableName);
  return Boolean(columns[columnName]);
}

module.exports = {
  async up(queryInterface, Sequelize) {
    if (!(await hasColumn(queryInterface, 'user_profiles', 'portfolio_url'))) {
      await queryInterface.addColumn('user_profiles', 'portfolio_url', {
        type: Sequelize.STRING(1000),
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    if (await hasColumn(queryInterface, 'user_profiles', 'portfolio_url')) {
      await queryInterface.removeColumn('user_profiles', 'portfolio_url');
    }
  },
};
