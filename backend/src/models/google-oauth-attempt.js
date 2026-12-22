'use strict';

module.exports = (sequelize, DataTypes) => {
  const GoogleOAuthAttempt = sequelize.define('GoogleOAuthAttempt', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false },
    state_hash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
    verifier_ciphertext: { type: DataTypes.TEXT, allowNull: false },
    verifier_iv: { type: DataTypes.STRING(32), allowNull: false },
    verifier_auth_tag: { type: DataTypes.STRING(32), allowNull: false },
    verifier_key_id: { type: DataTypes.STRING(32), allowNull: false },
    expires_at: { type: DataTypes.DATE, allowNull: false },
  }, {
    tableName: 'google_oauth_attempts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [{ name: 'google_oauth_attempts_user_expiry_idx', fields: ['user_id', 'expires_at'] }],
  });

  GoogleOAuthAttempt.associate = ({ User }) => {
    GoogleOAuthAttempt.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return GoogleOAuthAttempt;
};
