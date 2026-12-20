'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // MariaDB commits DDL independently. If interrupted, inspect these objects before retrying.
    await queryInterface.addColumn('users', 'email_verified_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });

    await queryInterface.createTable('auth_tokens', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        allowNull: false,
        primaryKey: true,
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      token_type: {
        type: Sequelize.ENUM('email_verification', 'password_reset'),
        allowNull: false,
      },
      token_hash: { type: Sequelize.STRING(64), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at: { type: Sequelize.DATE, allowNull: true },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    }, {
      engine: 'InnoDB',
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
      uniqueKeys: {
        auth_tokens_hash_unique: { fields: ['token_hash'] },
      },
    });

    await queryInterface.addIndex('auth_tokens', ['user_id', 'token_type', 'used_at', 'expires_at'], {
      name: 'auth_tokens_user_type_state_idx',
    });

    await queryInterface.createTable('user_sessions', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        allowNull: false,
        primaryKey: true,
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      family_id: { type: Sequelize.UUID, allowNull: false },
      refresh_token_hash: { type: Sequelize.STRING(64), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      revoked_at: { type: Sequelize.DATE, allowNull: true },
      last_used_at: { type: Sequelize.DATE, allowNull: true },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    }, {
      engine: 'InnoDB',
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
      uniqueKeys: {
        user_sessions_refresh_hash_unique: { fields: ['refresh_token_hash'] },
      },
    });

    await queryInterface.addIndex('user_sessions', ['family_id'], {
      name: 'user_sessions_family_idx',
    });
    await queryInterface.addIndex('user_sessions', ['user_id', 'revoked_at', 'expires_at'], {
      name: 'user_sessions_user_state_idx',
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('user_sessions');
    await queryInterface.dropTable('auth_tokens');
    await queryInterface.removeColumn('users', 'email_verified_at');
  },
};
