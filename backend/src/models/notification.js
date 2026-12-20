'use strict';

module.exports = (sequelize, DataTypes) => {
  const Notification = sequelize.define('Notification', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    type: { type: DataTypes.STRING(50), allowNull: false },
    title: { type: DataTypes.STRING(255), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    reference_type: { type: DataTypes.STRING(50), allowNull: true },
    reference_id: { type: DataTypes.UUID, allowNull: true },
    is_read: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    read_at: { type: DataTypes.DATE, allowNull: true },
    dedupe_key: { type: DataTypes.CHAR(64), allowNull: true, unique: true },
    email_status: {
      type: DataTypes.ENUM('not_requested', 'pending', 'sent', 'failed'),
      allowNull: false,
      defaultValue: 'not_requested',
    },
    email_error_code: { type: DataTypes.STRING(64), allowNull: true },
    email_sent_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'notifications',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [{ name: 'notifications_user_read_created_idx', fields: ['user_id', 'is_read', 'created_at'] }],
  });

  Notification.associate = ({ User }) => {
    Notification.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return Notification;
};
