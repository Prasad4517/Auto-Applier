'use strict';

module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define('User', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    name: { type: DataTypes.STRING(100), allowNull: false },
    email: { type: DataTypes.STRING(254), allowNull: false },
    password_hash: { type: DataTypes.STRING(255), allowNull: false },
    email_verified_at: { type: DataTypes.DATE, allowNull: true },
    status: {
      type: DataTypes.ENUM('active', 'inactive', 'suspended'),
      allowNull: false,
      defaultValue: 'active',
    },
  }, {
    tableName: 'users',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ unique: true, name: 'users_email_unique', fields: ['email'] }],
  });

  User.associate = ({ Resume, UserProfile, JobMatch, Notification, NotificationPreference, Application, ApplicationOutbox, AuthToken, UserSession, GmailConnection, AutomaticSendConsent, GoogleOAuthAttempt, JobObservation }) => {
    User.hasMany(Resume, { as: 'resumes', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasOne(UserProfile, { as: 'profile', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(JobMatch, { as: 'jobMatches', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(Notification, { as: 'notifications', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasOne(NotificationPreference, { as: 'notificationPreferences', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(Application, { as: 'applications', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(ApplicationOutbox, { as: 'applicationOutbox', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(AuthToken, { as: 'authTokens', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(UserSession, { as: 'sessions', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasOne(GmailConnection, { as: 'gmailConnection', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasOne(AutomaticSendConsent, { as: 'automaticSendConsent', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(GoogleOAuthAttempt, { as: 'googleOAuthAttempts', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    User.hasMany(JobObservation, { as: 'jobObservations', foreignKey: 'submitted_by_user_id', onDelete: 'SET NULL', onUpdate: 'CASCADE' });
  };

  return User;
};
