'use strict';

async function tableExists(queryInterface, expectedName) {
  const tables = await queryInterface.showAllTables();
  return tables.some((table) => {
    const name = typeof table === 'string' ? table : table?.tableName;
    return typeof name === 'string' && name.toLowerCase() === expectedName.toLowerCase();
  });
}

async function ensureIndex(queryInterface, tableName, fields, options) {
  const indexes = await queryInterface.showIndex(tableName);
  if (!indexes.some((index) => index.name === options.name)) {
    await queryInterface.addIndex(tableName, fields, options);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableOptions = { engine: 'InnoDB', charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' };
    const timestamps = () => ({
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });

    if (!(await tableExists(queryInterface, 'gmail_connections'))) {
      await queryInterface.createTable('gmail_connections', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        user_id: { type: Sequelize.UUID, allowNull: false, unique: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        google_subject: { type: Sequelize.STRING(255), allowNull: true },
        email: { type: Sequelize.STRING(254), allowNull: true },
        scopes: { type: Sequelize.JSON, allowNull: false },
        token_ciphertext: { type: Sequelize.TEXT('long'), allowNull: true },
        token_iv: { type: Sequelize.STRING(32), allowNull: true },
        token_auth_tag: { type: Sequelize.STRING(32), allowNull: true },
        token_key_id: { type: Sequelize.STRING(32), allowNull: true },
        token_expires_at: { type: Sequelize.DATE, allowNull: true },
        state: { type: Sequelize.ENUM('connected', 'reauth_required', 'revoked'), allowNull: false, defaultValue: 'connected' },
        connected_at: { type: Sequelize.DATE, allowNull: true },
        revoked_at: { type: Sequelize.DATE, allowNull: true },
        ...timestamps(),
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'gmail_connections', ['state'], { name: 'gmail_connections_state_idx' });
    await ensureIndex(queryInterface, 'gmail_connections', ['google_subject'], { name: 'gmail_connections_google_subject_idx' });

    if (!(await tableExists(queryInterface, 'automatic_send_consents'))) {
      await queryInterface.createTable('automatic_send_consents', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        user_id: { type: Sequelize.UUID, allowNull: false, unique: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        policy_version: { type: Sequelize.STRING(64), allowNull: false },
        state: { type: Sequelize.ENUM('active', 'paused', 'withdrawn'), allowNull: false },
        accepted_at: { type: Sequelize.DATE, allowNull: false },
        paused_at: { type: Sequelize.DATE, allowNull: true },
        withdrawn_at: { type: Sequelize.DATE, allowNull: true },
        ...timestamps(),
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'automatic_send_consents', ['state', 'policy_version'], { name: 'automatic_send_consents_state_idx' });

    if (!(await tableExists(queryInterface, 'google_oauth_attempts'))) {
      await queryInterface.createTable('google_oauth_attempts', {
        id: { type: Sequelize.UUID, defaultValue: Sequelize.UUIDV4, allowNull: false, primaryKey: true },
        user_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
        state_hash: { type: Sequelize.CHAR(64), allowNull: false, unique: true },
        verifier_ciphertext: { type: Sequelize.TEXT, allowNull: false },
        verifier_iv: { type: Sequelize.STRING(32), allowNull: false },
        verifier_auth_tag: { type: Sequelize.STRING(32), allowNull: false },
        verifier_key_id: { type: Sequelize.STRING(32), allowNull: false },
        expires_at: { type: Sequelize.DATE, allowNull: false },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      }, tableOptions);
    }
    await ensureIndex(queryInterface, 'google_oauth_attempts', ['user_id', 'expires_at'], { name: 'google_oauth_attempts_user_expiry_idx' });
  },

  async down(queryInterface) {
    for (const tableName of ['google_oauth_attempts', 'automatic_send_consents', 'gmail_connections']) {
      if (await tableExists(queryInterface, tableName)) await queryInterface.dropTable(tableName);
    }
  },
};
