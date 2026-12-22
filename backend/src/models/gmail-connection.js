'use strict';

module.exports = (sequelize, DataTypes) => {
  const GmailConnection = sequelize.define('GmailConnection', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    google_subject: { type: DataTypes.STRING(255), allowNull: true },
    email: { type: DataTypes.STRING(254), allowNull: true },
    scopes: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    token_ciphertext: { type: DataTypes.TEXT('long'), allowNull: true },
    token_iv: { type: DataTypes.STRING(32), allowNull: true },
    token_auth_tag: { type: DataTypes.STRING(32), allowNull: true },
    token_key_id: { type: DataTypes.STRING(32), allowNull: true },
    token_expires_at: { type: DataTypes.DATE, allowNull: true },
    state: { type: DataTypes.ENUM('connected', 'reauth_required', 'revoked'), allowNull: false, defaultValue: 'connected' },
    connected_at: { type: DataTypes.DATE, allowNull: true },
    revoked_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'gmail_connections',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'gmail_connections_state_idx', fields: ['state'] },
      { name: 'gmail_connections_google_subject_idx', fields: ['google_subject'] },
    ],
  });

  GmailConnection.associate = ({ User }) => {
    GmailConnection.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return GmailConnection;
};
