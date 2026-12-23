'use strict';

const { SEARCH_RESULT_INGESTION_STATUSES, SEARCH_RESULT_TYPES } = require('../constants/discovery-constants');

module.exports = (sequelize, DataTypes) => {
  const DiscoverySearchResult = sequelize.define('DiscoverySearchResult', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
  provider: { type: DataTypes.ENUM('tavily'), allowNull: false, defaultValue: 'tavily' },
  url_hash: { type: DataTypes.CHAR(64), allowNull: false },
  result_url: { type: DataTypes.STRING(2048), allowNull: false },
  title: { type: DataTypes.STRING(500), allowNull: false },
  source_host: { type: DataTypes.STRING(253), allowNull: false },
  result_type: { type: DataTypes.ENUM(...SEARCH_RESULT_TYPES), allowNull: false, defaultValue: 'unknown' },
  query_hash: { type: DataTypes.CHAR(64), allowNull: false },
  provider_rank: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  relevance_score: { type: DataTypes.DECIMAL(8, 6), allowNull: true },
  published_at: { type: DataTypes.DATE, allowNull: true },
  board_candidate_processed_at: { type: DataTypes.DATE, allowNull: true },
  ingestion_status: { type: DataTypes.ENUM(...SEARCH_RESULT_INGESTION_STATUSES), allowNull: false, defaultValue: 'pending' },
  ingestion_attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  last_ingestion_error_code: { type: DataTypes.STRING(64), allowNull: true },
  last_ingestion_attempt_at: { type: DataTypes.DATE, allowNull: true },
  next_ingestion_at: { type: DataTypes.DATE, allowNull: true },
  ingested_at: { type: DataTypes.DATE, allowNull: true },
  canonical_job_id: { type: DataTypes.UUID, allowNull: true },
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
    { name: 'discovery_search_result_board_candidate_idx', fields: ['result_type', 'board_candidate_processed_at'] },
    { name: 'discovery_search_results_ingestion_due_idx', fields: ['ingestion_status', 'next_ingestion_at', 'last_seen_at'] },
  ],
  });

  DiscoverySearchResult.associate = ({ DiscoverySearchResultQuery }) => {
    DiscoverySearchResult.hasMany(DiscoverySearchResultQuery, { as: 'queryGroups', foreignKey: 'search_result_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return DiscoverySearchResult;
};
