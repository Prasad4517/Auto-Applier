'use strict';

module.exports = (sequelize, DataTypes) => {
  const AuthToken = sequelize.define('AuthToken', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    token_type: {
      type: DataTypes.ENUM('email_verification', 'password_reset'),
      allowNull: false,
    },
    token_hash: { type: DataTypes.STRING(64), allowNull: false },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'auth_tokens',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [
      { unique: true, name: 'auth_tokens_hash_unique', fields: ['token_hash'] },
      { name: 'auth_tokens_user_type_state_idx', fields: ['user_id', 'token_type', 'used_at', 'expires_at'] },
    ],
  });

  AuthToken.associate = ({ User }) => {
    AuthToken.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return AuthToken;
};
