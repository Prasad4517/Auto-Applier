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

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableOptions = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };
    await addColumnIfMissing(queryInterface, 'jobs', 'risk_status', {
      type: Sequelize.ENUM('clear', 'review_required', 'blocked'), allowNull: false, defaultValue: 'review_required',
    });
    await addColumnIfMissing(queryInterface, 'jobs', 'risk_flags', { type: Sequelize.JSON, allowNull: true });
    await addColumnIfMissing(queryInterface, 'jobs', 'requisition_id', { type: Sequelize.STRING(255), allowNull: true });

    const tables = await queryInterface.showAllTables();
    const tableExists = tables.some((table) => String(typeof table === 'string' ? table : table.tableName).toLowerCase() === 'job_duplicate_candidates');
    if (!tableExists) {
      await queryInterface.createTable('job_duplicate_candidates', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        job_a_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'jobs', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        job_b_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'jobs', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        similarity_score: { type: Sequelize.DECIMAL(5, 4), allowNull: false },
        reason: { type: Sequelize.STRING(100), allowNull: false },
        status: { type: Sequelize.ENUM('pending', 'confirmed_same', 'confirmed_distinct'), allowNull: false, defaultValue: 'pending' },
        reviewed_by: { type: Sequelize.UUID, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE' },
        reviewed_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    const indexes = await queryInterface.showIndex('job_duplicate_candidates');
    if (!indexes.some((index) => index.name === 'job_duplicate_pair_unique')) {
      await queryInterface.addIndex('job_duplicate_candidates', ['job_a_id', 'job_b_id'], { name: 'job_duplicate_pair_unique', unique: true });
    }
    if (!indexes.some((index) => index.name === 'job_duplicate_status_created_idx')) {
      await queryInterface.addIndex('job_duplicate_candidates', ['status', 'created_at'], { name: 'job_duplicate_status_created_idx' });
    }
  },

  async down(queryInterface) {
    const tables = await queryInterface.showAllTables();
    if (tables.some((table) => String(typeof table === 'string' ? table : table.tableName).toLowerCase() === 'job_duplicate_candidates')) {
      await queryInterface.dropTable('job_duplicate_candidates');
    }
    for (const column of ['requisition_id', 'risk_flags', 'risk_status']) {
      if (await hasColumn(queryInterface, 'jobs', column)) await queryInterface.removeColumn('jobs', column);
    }
  },
};
