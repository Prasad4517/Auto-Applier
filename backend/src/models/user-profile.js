'use strict';

module.exports = (sequelize, DataTypes) => {
  const emptyArray = () => [];
  const UserProfile = sequelize.define('UserProfile', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      primaryKey: true,
    },
    user_id: { type: DataTypes.UUID, allowNull: false },
    full_name: { type: DataTypes.STRING(100), allowNull: true },
    headline: { type: DataTypes.STRING(255), allowNull: true },
    summary: { type: DataTypes.TEXT, allowNull: true },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    current_location: { type: DataTypes.STRING(255), allowNull: true },
    linkedin_url: { type: DataTypes.STRING(1000), allowNull: true },
    github_url: { type: DataTypes.STRING(1000), allowNull: true },
    portfolio_url: { type: DataTypes.STRING(1000), allowNull: true },
    total_experience_months: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, defaultValue: null },
    full_time_experience_months: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, defaultValue: null },
    internship_experience_months: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true, defaultValue: null },
    current_job_title: { type: DataTypes.STRING(255), allowNull: true },
    skills: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    work_experience: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    education: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    projects: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    certifications: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    preferred_roles: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
    preferred_locations: { type: DataTypes.JSON, allowNull: false, defaultValue: emptyArray },
  }, {
    tableName: 'user_profiles',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [{ unique: true, name: 'user_profiles_user_unique', fields: ['user_id'] }],
  });

  UserProfile.associate = ({ User }) => {
    UserProfile.belongsTo(User, { as: 'user', foreignKey: 'user_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return UserProfile;
};
