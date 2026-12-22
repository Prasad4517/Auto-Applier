'use strict';

const AppError = require('../../errors/app-error');
const { DiscoverySource, DiscoverySourceCheckpoint, JobObservation } = require('../../models');

const SOURCE_TYPES = new Set(['greenhouse', 'lever', 'ashby']);
const PERMISSION_STATES = new Set(['pending_review', 'approved', 'blocked']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sourceBaseUrl(sourceType, boardIdentifier) {
  const host = {
    greenhouse: 'https://job-boards.greenhouse.io',
    lever: 'https://jobs.lever.co',
    ashby: 'https://jobs.ashbyhq.com',
  }[sourceType];
  return `${host}/${encodeURIComponent(boardIdentifier)}`;
}

function validateSourceValues(input, { existing = null, partial = false } = {}) {
  const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const allowed = new Set([
    'source_type', 'company_name', 'board_identifier', 'country',
    'permission_status', 'permission_reference', 'enabled', 'scan_interval_minutes',
  ]);
  if (Object.keys(payload).some((key) => !allowed.has(key))) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE', 'The source contains an unsupported field.');
  }

  const value = {
    source_type: payload.source_type ?? existing?.source_type,
    company_name: payload.company_name ?? existing?.company_name,
    board_identifier: payload.board_identifier ?? existing?.board_identifier,
    country: payload.country === undefined ? (existing?.country || null) : payload.country,
    permission_status: payload.permission_status ?? existing?.permission_status ?? 'pending_review',
    permission_reference: payload.permission_reference === undefined
      ? (existing?.permission_reference || null)
      : payload.permission_reference,
    enabled: payload.enabled === undefined ? Boolean(existing?.enabled) : payload.enabled,
    scan_interval_minutes: payload.scan_interval_minutes ?? existing?.scan_interval_minutes ?? 180,
  };

  if (!SOURCE_TYPES.has(value.source_type)) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_TYPE', 'Choose Greenhouse, Lever, or Ashby.');
  }
  if (typeof value.company_name !== 'string' || !value.company_name.trim() || value.company_name.trim().length > 255) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_COMPANY', 'Company name is required and must be 255 characters or fewer.');
  }
  if (typeof value.board_identifier !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value.board_identifier)) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_IDENTIFIER', 'The public ATS board identifier is invalid.');
  }
  if (value.country !== null && (typeof value.country !== 'string' || value.country.trim().length > 100)) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_COUNTRY', 'Country must be text of 100 characters or fewer.');
  }
  if (!PERMISSION_STATES.has(value.permission_status)) {
    throw new AppError(400, 'INVALID_DISCOVERY_PERMISSION_STATUS', 'The source permission status is invalid.');
  }
  if (value.permission_reference !== null
      && (typeof value.permission_reference !== 'string' || value.permission_reference.trim().length > 1000)) {
    throw new AppError(400, 'INVALID_DISCOVERY_PERMISSION_REFERENCE', 'Permission reference must be text of 1000 characters or fewer.');
  }
  if (typeof value.enabled !== 'boolean') {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_ENABLED', 'Enabled must be true or false.');
  }
  if (!Number.isSafeInteger(Number(value.scan_interval_minutes)) || Number(value.scan_interval_minutes) < 60 || Number(value.scan_interval_minutes) > 1440) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_INTERVAL', 'Source scan interval must be between 60 and 1440 minutes.');
  }
  value.company_name = value.company_name.trim();
  value.board_identifier = value.board_identifier.trim().toLowerCase();
  value.country = typeof value.country === 'string' && value.country.trim() ? value.country.trim() : null;
  value.permission_reference = typeof value.permission_reference === 'string' && value.permission_reference.trim()
    ? value.permission_reference.trim()
    : null;
  value.scan_interval_minutes = Number(value.scan_interval_minutes);
  if (value.permission_status === 'blocked') value.enabled = false;
  if (value.permission_status === 'approved' && !value.permission_reference) {
    throw new AppError(400, 'DISCOVERY_PERMISSION_REFERENCE_REQUIRED', 'Add the reviewed permission basis before approving this source.');
  }
  if (value.enabled && (value.permission_status !== 'approved' || !value.permission_reference)) {
    throw new AppError(400, 'DISCOVERY_SOURCE_PERMISSION_REQUIRED', 'A source must have an approved permission basis before it can be enabled.');
  }

  if (partial && !existing) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The discovery source was not found.');
  const sourceKey = `${value.source_type}:${value.board_identifier.toLowerCase()}`;
  return {
    ...value,
    source_key: sourceKey,
    base_url: sourceBaseUrl(value.source_type, value.board_identifier),
  };
}

function normalizeError(error) {
  if (error?.name === 'SequelizeUniqueConstraintError') {
    throw new AppError(409, 'DISCOVERY_SOURCE_ALREADY_EXISTS', 'This ATS board is already registered.');
  }
  throw error;
}

async function listSources() {
  return DiscoverySource.findAll({
    include: [{ model: DiscoverySourceCheckpoint, as: 'checkpoint', required: false }],
    order: [['company_name', 'ASC'], ['source_type', 'ASC']],
  });
}

async function createSource(input) {
  const values = validateSourceValues(input);
  try {
    const source = await DiscoverySource.sequelize.transaction(async (transaction) => {
      const created = await DiscoverySource.create(values, { transaction });
      await DiscoverySourceCheckpoint.create({ source_id: created.id, updated_at: new Date() }, { transaction });
      return created;
    });
    return source.reload({ include: [{ model: DiscoverySourceCheckpoint, as: 'checkpoint', required: false }] });
  } catch (error) {
    return normalizeError(error);
  }
}

async function updateSource(sourceId, input) {
  if (!UUID_PATTERN.test(String(sourceId || ''))) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_ID', 'The discovery source identifier is invalid.');
  }
  const source = await DiscoverySource.findByPk(sourceId);
  if (!source) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The discovery source was not found.');
  const values = validateSourceValues(input, { existing: source.toJSON(), partial: true });
  const identityChanged = values.source_type !== source.source_type || values.board_identifier.toLowerCase() !== source.board_identifier.toLowerCase();
  if (identityChanged) {
    const observationCount = await JobObservation.count({ where: { source_id: source.id } });
    if (observationCount > 0) {
      throw new AppError(409, 'DISCOVERY_SOURCE_IDENTITY_IMMUTABLE', 'Create a new source to change an ATS type or board identifier after jobs have been observed.');
    }
  }
  try {
    await source.update(values);
    return source.reload({ include: [{ model: DiscoverySourceCheckpoint, as: 'checkpoint', required: false }] });
  } catch (error) {
    return normalizeError(error);
  }
}

module.exports = {
  createSource,
  listSources,
  sourceBaseUrl,
  updateSource,
  validateSourceValues,
};
