'use strict';

module.exports = (sequelize, DataTypes) => {
  const AutomaticSendConsent = sequelize.define('AutomaticSendConsent', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    selected_resume_id: { type: DataTypes.UUID, allowNull: true },
    policy_version: { type: DataTypes.STRING(64), allowNull: false },
    state: { type: DataTypes.ENUM('active', 'paused', 'withdrawn'), allowNull: false },
    accepted_at: { type: DataTypes.DATE, allowNull: false },
    paused_at: { type: DataTypes.DATE, allowNull: true },
    withdrawn_at: { type: DataTypes.DATE, allowNull: true },
  }, {
    tableName: 'automatic_send_consents',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ name: 'automatic_send_consents_state_idx', fields: ['state', 'policy_version'] }],
  });

  AutomaticSendConsent.associate = ({ User, Resume }) => {
    AutomaticSendConsent.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
    AutomaticSendConsent.belongsTo(Resume, { as: 'selectedResume', foreignKey: 'selected_resume_id', constraints: false });
  };

  return AutomaticSendConsent;
};
