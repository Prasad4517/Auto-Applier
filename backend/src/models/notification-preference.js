'use strict';

module.exports = (sequelize, DataTypes) => {
  const NotificationPreference = sequelize.define('NotificationPreference', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    in_app_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    email_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    new_job_alerts: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    walkin_alerts: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    application_alerts: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  }, {
    tableName: 'notification_preferences',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ unique: true, name: 'notification_preferences_user_unique', fields: ['user_id'] }],
  });

  NotificationPreference.associate = ({ User }) => {
    NotificationPreference.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return NotificationPreference;
};
