'use strict';

module.exports = (sequelize, DataTypes) => {
  const ApplicationOutbox = sequelize.define('ApplicationOutbox', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false },
    application_id: { type: DataTypes.UUID, allowNull: false },
    resume_id: { type: DataTypes.UUID, allowNull: false },
    revision: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    state: {
      type: DataTypes.ENUM('queued', 'sending', 'retry_wait', 'sent', 'failed', 'delivery_unknown', 'cancelled'),
      allowNull: false,
      defaultValue: 'queued',
    },
    snapshot_ciphertext: { type: DataTypes.TEXT('long'), allowNull: false },
    snapshot_iv: { type: DataTypes.STRING(32), allowNull: false },
    snapshot_auth_tag: { type: DataTypes.STRING(32), allowNull: false },
    snapshot_key_id: { type: DataTypes.STRING(32), allowNull: false },
    resume_sha256: { type: DataTypes.CHAR(64), allowNull: false },
    reserved_at: { type: DataTypes.DATE, allowNull: false },
    attempt_count: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    next_attempt_at: { type: DataTypes.DATE, allowNull: true },
    lease_token: { type: DataTypes.STRING(64), allowNull: true },
    lease_expires_at: { type: DataTypes.DATE, allowNull: true },
    provider_message_id: { type: DataTypes.STRING(255), allowNull: true },
    last_error_code: { type: DataTypes.STRING(64), allowNull: true },
    sent_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'application_outbox',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'application_outbox_revision_unique', unique: true, fields: ['application_id', 'revision'] },
      { name: 'application_outbox_state_due_idx', fields: ['state', 'next_attempt_at', 'created_at'] },
      { name: 'application_outbox_user_reserved_idx', fields: ['user_id', 'reserved_at', 'state'] },
    ],
  });

  ApplicationOutbox.associate = ({ User, Application, Resume }) => {
    ApplicationOutbox.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    ApplicationOutbox.belongsTo(Application, { as: 'application', foreignKey: 'application_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    ApplicationOutbox.belongsTo(Resume, { as: 'resume', foreignKey: 'resume_id', constraints: false });
  };

  return ApplicationOutbox;
};
