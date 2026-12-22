'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable('job_observations');
    if (!columns.source_id || !columns.source_url) {
      throw new Error('job_observations must exist with source_id and source_url before their nullability can be repaired.');
    }

    // Keep the existing foreign key. Sequelize's MySQL/MariaDB changeColumn
    // generator emits ADD FOREIGN KEY instead of CHANGE COLUMN when references
    // are included, so references must not be repeated here.
    if (columns.source_id.allowNull !== true) {
      await queryInterface.changeColumn('job_observations', 'source_id', {
        type: Sequelize.UUID,
        allowNull: true,
      });
    }
    if (columns.source_url.allowNull !== true) {
      await queryInterface.changeColumn('job_observations', 'source_url', {
        type: Sequelize.STRING(1000),
        allowNull: true,
      });
    }
  },

  async down(queryInterface, Sequelize) {
    const [rows] = await queryInterface.sequelize.query(
      'SELECT COUNT(*) AS count FROM job_observations WHERE source_id IS NULL OR source_url IS NULL',
    );
    if (Number(rows?.[0]?.count || 0) > 0) {
      throw new Error('Cannot restore required job observation sources while source-less observations exist. Preserve or remove those observations first.');
    }

    await queryInterface.changeColumn('job_observations', 'source_id', {
      type: Sequelize.UUID,
      allowNull: false,
    });
    await queryInterface.changeColumn('job_observations', 'source_url', {
      type: Sequelize.STRING(1000),
      allowNull: false,
    });
  },
};
