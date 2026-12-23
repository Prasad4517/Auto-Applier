'use strict';

const { DISCOVERY_PROVIDER_TYPES } = require('../constants/discovery-constants');

module.exports = (sequelize, DataTypes) => {
  const DiscoverySearchResultQuery = sequelize.define('DiscoverySearchResultQuery', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, allowNull: false, primaryKey: true },
    search_result_id: { type: DataTypes.UUID, allowNull: false },
    provider: { type: DataTypes.STRING(32), allowNull: false, validate: { isIn: [DISCOVERY_PROVIDER_TYPES] } },
    query_hash: { type: DataTypes.CHAR(64), allowNull: false },
    cohort_hash: { type: DataTypes.CHAR(64), allowNull: false },
    query_kind: { type: DataTypes.STRING(40), allowNull: false },
    first_seen_at: { type: DataTypes.DATE, allowNull: false },
    last_seen_at: { type: DataTypes.DATE, allowNull: false },
  }, {
    tableName: 'discovery_search_result_queries',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { name: 'discovery_search_result_query_group_uq', unique: true, fields: ['search_result_id', 'provider', 'query_hash', 'cohort_hash', 'query_kind'] },
      { name: 'discovery_search_result_query_group_idx', fields: ['provider', 'query_hash', 'cohort_hash'] },
    ],
  });

  DiscoverySearchResultQuery.associate = ({ DiscoverySearchResult }) => {
    DiscoverySearchResultQuery.belongsTo(DiscoverySearchResult, { as: 'searchResult', foreignKey: 'search_result_id', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
  };

  return DiscoverySearchResultQuery;
};
