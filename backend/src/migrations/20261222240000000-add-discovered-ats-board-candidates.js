'use strict';

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => {
    const name = typeof table === 'string' ? table : table?.tableName;
    return typeof name === 'string' && name.toLowerCase() === expectedName.toLowerCase();
  });
}

async function hasColumn(queryInterface, tableName, columnName) {
  const columns = await queryInterface.describeTable(tableName);
  return Boolean(columns[columnName]);
}

async function addColumnIfMissing(queryInterface, tableName, columnName, definition) {
  if (!(await hasColumn(queryInterface, tableName, columnName))) {
    await queryInterface.addColumn(tableName, columnName, definition);
  }
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) {
    await queryInterface.addIndex(tableName, fields, options);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    if (!(await tableExists(queryInterface, 'discovery_search_results'))
        || !(await tableExists(queryInterface, 'discovery_sources'))) {
      throw new Error('Apply the provider-query and source-registry migrations before ATS board candidate discovery.');
    }

    await addColumnIfMissing(queryInterface, 'discovery_search_results', 'board_candidate_processed_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await ensureIndex(queryInterface, 'discovery_search_results', ['result_type', 'board_candidate_processed_at'], {
      name: 'discovery_search_result_board_candidate_idx',
    });

    await addColumnIfMissing(queryInterface, 'discovery_sources', 'discovery_origin', {
      type: Sequelize.ENUM('manual', 'tavily_search'),
      allowNull: false,
      defaultValue: 'manual',
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'discovered_from_search_result_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'board_validation_status', {
      type: Sequelize.ENUM('not_checked', 'valid', 'invalid', 'permission_required', 'failed'),
      allowNull: false,
      defaultValue: 'not_checked',
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'board_validated_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'discovery_sources', 'board_validation_code', {
      type: Sequelize.STRING(64),
      allowNull: true,
    });
    await ensureIndex(queryInterface, 'discovery_sources', ['discovery_origin', 'board_validation_status'], {
      name: 'discovery_sources_origin_validation_idx',
    });
    await ensureIndex(queryInterface, 'discovery_sources', ['discovered_from_search_result_id'], {
      name: 'discovery_sources_search_result_idx',
    });
    const sourceConstraints = await queryInterface.showConstraint('discovery_sources');
    if (!sourceConstraints.some((constraint) => constraint.constraintName === 'discovery_sources_search_result_fk')) {
      await queryInterface.addConstraint('discovery_sources', {
        fields: ['discovered_from_search_result_id'],
        type: 'foreign key',
        name: 'discovery_sources_search_result_fk',
        references: { table: 'discovery_search_results', field: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      });
    }
  },

  async down(queryInterface) {
    if (await tableExists(queryInterface, 'discovery_sources')) {
      const constraints = await queryInterface.showConstraint('discovery_sources');
      if (constraints.some((constraint) => constraint.constraintName === 'discovery_sources_search_result_fk')) {
        await queryInterface.removeConstraint('discovery_sources', 'discovery_sources_search_result_fk');
      }
    }
    for (const [tableName, indexName] of [
      ['discovery_sources', 'discovery_sources_search_result_idx'],
      ['discovery_sources', 'discovery_sources_origin_validation_idx'],
      ['discovery_search_results', 'discovery_search_result_board_candidate_idx'],
    ]) {
      if (!(await tableExists(queryInterface, tableName))) continue;
      const indexes = await queryInterface.showIndex(tableName);
      if (indexes.some((index) => index.name === indexName)) await queryInterface.removeIndex(tableName, indexName);
    }
    for (const [tableName, columnName] of [
      ['discovery_sources', 'board_validation_code'],
      ['discovery_sources', 'board_validated_at'],
      ['discovery_sources', 'board_validation_status'],
      ['discovery_sources', 'discovered_from_search_result_id'],
      ['discovery_sources', 'discovery_origin'],
      ['discovery_search_results', 'board_candidate_processed_at'],
    ]) {
      if (await tableExists(queryInterface, tableName) && await hasColumn(queryInterface, tableName, columnName)) {
        await queryInterface.removeColumn(tableName, columnName);
      }
    }
  },
};
