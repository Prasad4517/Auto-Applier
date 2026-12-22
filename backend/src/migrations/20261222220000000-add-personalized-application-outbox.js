'use strict';

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => String(typeof table === 'string' ? table : table?.tableName).toLowerCase() === expectedName.toLowerCase());
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) await queryInterface.addIndex(tableName, fields, options);
}

async function ensureConstraint(queryInterface, tableName, options) {
  const constraints = await queryInterface.showConstraint(tableName, options.name);
  if (!constraints.some((constraint) => constraint.constraintName === options.name)) {
    await queryInterface.addConstraint(tableName, options);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };
    const consentColumns = await queryInterface.describeTable('automatic_send_consents');
    if (!consentColumns.selected_resume_id) {
      await queryInterface.addColumn('automatic_send_consents', 'selected_resume_id', { type: Sequelize.UUID, allowNull: true });
    }
    await ensureConstraint(queryInterface, 'automatic_send_consents', {
      fields: ['selected_resume_id', 'user_id'],
      type: 'foreign key',
      name: 'automatic_send_consent_resume_owner_fk',
      references: { table: 'resumes', fields: ['id', 'user_id'] },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
    });
    await ensureIndex(queryInterface, 'applications', ['id', 'user_id'], { name: 'applications_id_user_unique', unique: true });

    if (!(await tableExists(queryInterface, 'application_outbox'))) {
      await queryInterface.createTable('application_outbox', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        user_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        application_id: { type: Sequelize.UUID, allowNull: false },
        resume_id: { type: Sequelize.UUID, allowNull: false },
        revision: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
        state: { type: Sequelize.ENUM('queued', 'sending', 'retry_wait', 'sent', 'failed', 'delivery_unknown', 'cancelled'), allowNull: false, defaultValue: 'queued' },
        snapshot_ciphertext: { type: Sequelize.TEXT('long'), allowNull: false },
        snapshot_iv: { type: Sequelize.STRING(32), allowNull: false },
        snapshot_auth_tag: { type: Sequelize.STRING(32), allowNull: false },
        snapshot_key_id: { type: Sequelize.STRING(32), allowNull: false },
        resume_sha256: { type: Sequelize.CHAR(64), allowNull: false },
        reserved_at: { type: Sequelize.DATE, allowNull: false },
        attempt_count: { type: Sequelize.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0 },
        next_attempt_at: { type: Sequelize.DATE, allowNull: true },
        lease_token: { type: Sequelize.STRING(64), allowNull: true },
        lease_expires_at: { type: Sequelize.DATE, allowNull: true },
        provider_message_id: { type: Sequelize.STRING(255), allowNull: true },
        last_error_code: { type: Sequelize.STRING(64), allowNull: true },
        sent_at: { type: Sequelize.DATE, allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tables);
    }
    await ensureConstraint(queryInterface, 'application_outbox', {
      fields: ['application_id', 'user_id'],
      type: 'foreign key',
      name: 'application_outbox_application_owner_fk',
      references: { table: 'applications', fields: ['id', 'user_id'] },
      onUpdate: 'CASCADE',
      onDelete: 'CASCADE',
    });
    await ensureConstraint(queryInterface, 'application_outbox', {
      fields: ['resume_id', 'user_id'],
      type: 'foreign key',
      name: 'application_outbox_resume_owner_fk',
      references: { table: 'resumes', fields: ['id', 'user_id'] },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
    });
    await ensureIndex(queryInterface, 'application_outbox', ['application_id', 'revision'], { name: 'application_outbox_revision_unique', unique: true });
    await ensureIndex(queryInterface, 'application_outbox', ['state', 'next_attempt_at', 'created_at'], { name: 'application_outbox_state_due_idx' });
    await ensureIndex(queryInterface, 'application_outbox', ['user_id', 'reserved_at', 'state'], { name: 'application_outbox_user_reserved_idx' });
  },

  async down(queryInterface) {
    if (await tableExists(queryInterface, 'application_outbox')) await queryInterface.dropTable('application_outbox');
    const applicationIndexes = await queryInterface.showIndex('applications');
    if (applicationIndexes.some((index) => index.name === 'applications_id_user_unique')) {
      await queryInterface.removeIndex('applications', 'applications_id_user_unique');
    }
    const consentColumns = await queryInterface.describeTable('automatic_send_consents');
    if (consentColumns.selected_resume_id) {
      const constraints = await queryInterface.showConstraint('automatic_send_consents', 'automatic_send_consent_resume_owner_fk');
      if (constraints.some((constraint) => constraint.constraintName === 'automatic_send_consent_resume_owner_fk')) {
        await queryInterface.removeConstraint('automatic_send_consents', 'automatic_send_consent_resume_owner_fk');
      }
      await queryInterface.removeColumn('automatic_send_consents', 'selected_resume_id');
    }
  },
};
