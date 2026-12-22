'use strict';

module.exports = (sequelize, DataTypes) => sequelize.define('DiscoverySearchResult', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
  provider: { type: DataTypes.ENUM('tavily'), allowNull: false, defaultValue: 'tavily' },
  url_hash: { type: DataTypes.CHAR(64), allowNull: false },
  result_url: { type: DataTypes.STRING(2048), allowNull: false },
  title: { type: DataTypes.STRING(500), allowNull: false },
  source_host: { type: DataTypes.STRING(253), allowNull: false },
  result_type: { type: DataTypes.ENUM('job_posting', 'career_page', 'ats_board', 'unknown'), allowNull: false, defaultValue: 'unknown' },
  query_hash: { type: DataTypes.CHAR(64), allowNull: false },
  provider_rank: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  relevance_score: { type: DataTypes.DECIMAL(8, 6), allowNull: true },
  published_at: { type: DataTypes.DATE, allowNull: true },
  first_seen_at: { type: DataTypes.DATE, allowNull: false },
  last_seen_at: { type: DataTypes.DATE, allowNull: false },
}, {
  tableName: 'discovery_search_results',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    { name: 'discovery_search_result_provider_url_uq', unique: true, fields: ['provider', 'url_hash'] },
    { name: 'discovery_search_result_type_seen_idx', fields: ['result_type', 'last_seen_at'] },
    { name: 'discovery_search_result_query_idx', fields: ['query_hash'] },
  ],
});
