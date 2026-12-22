'use strict';

const crypto = require('node:crypto');
const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const { DiscoverySource, DiscoverySourceCheckpoint, JobObservation, DiscoverySearchResult } = require('../../models');
const { AUTHORIZED_FEED_SOURCE_TYPES, DISCOVERY_SOURCE_TYPES, MAX_SOURCE_REQUESTS_PER_RUN, MAX_SOURCE_RESULTS_PER_RUN } = require('../../constants/discovery-constants');
const { JOOBLE_HOSTS } = require('./providers/jooble-provider');
const { isAllowedSourceHost, isBlockedHost, normalizeSourceUrl } = require('./content-extractor');

const SOURCE_TYPES = new Set(DISCOVERY_SOURCE_TYPES);
const PERMISSION_STATES = new Set(['pending_review', 'approved', 'blocked']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COUNTRY_CODES = new Set(Object.keys(JOOBLE_HOSTS));

const SOURCE_INCLUDES = [
  { model: DiscoverySourceCheckpoint, as: 'checkpoint', required: false },
  {
    model: DiscoverySearchResult,
    as: 'discoveryResult',
    required: false,
    attributes: ['id', 'result_url', 'title', 'first_seen_at', 'last_seen_at'],
  },
];

function sourceBaseUrl(sourceType, identifier, existingBaseUrl = null, sourceConfig = {}) {
  if (sourceType === 'rss') return sourceConfig.feed_url;
  if (sourceType === 'hacker_news') return `https://news.ycombinator.com/item?id=${encodeURIComponent(identifier)}`;
  if (sourceType === 'jooble') return `https://${JOOBLE_HOSTS[String(sourceConfig.country_code || '').toUpperCase()] || JOOBLE_HOSTS.US}`;
  let leverHost = 'jobs.lever.co';
  if (sourceType === 'lever' && typeof existingBaseUrl === 'string') {
    try {
      if (new URL(existingBaseUrl).hostname.toLowerCase() === 'jobs.eu.lever.co') leverHost = 'jobs.eu.lever.co';
    } catch { leverHost = 'jobs.lever.co'; }
  }
  const host = {
    greenhouse: 'https://job-boards.greenhouse.io',
    lever: `https://${leverHost}`,
    ashby: 'https://jobs.ashbyhq.com',
  }[sourceType];
  return `${host}/${encodeURIComponent(identifier)}`;
}

function cleanFeedUrl(value) {
  if (typeof value !== 'string') return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isBlockedHost(host) || !isAllowedSourceHost(host)) return null;
  return normalizeSourceUrl(url.toString());
}

function normalizedSourceConfig(sourceType, input, existing = null) {
  const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (sourceType === 'rss') {
    const feedUrl = payload.feed_url ?? existing?.feed_url;
    const safeUrl = cleanFeedUrl(feedUrl);
    if (!safeUrl) throw new AppError(400, 'DISCOVERY_SOURCE_FEED_URL_INVALID', 'RSS feed URL must be HTTPS on an approved source host.');
    return { feed_url: safeUrl };
  }
  if (sourceType === 'jooble') {
    const countryCode = String(payload.country_code ?? existing?.country_code ?? '').trim().toUpperCase();
    const keywords = String(payload.keywords ?? existing?.keywords ?? '').trim();
    const location = String(payload.location ?? existing?.location ?? '').trim();
    if (!COUNTRY_CODES.has(countryCode) || !keywords || keywords.length > 250 || !location || location.length > 100) {
      throw new AppError(400, 'DISCOVERY_SOURCE_CONFIG_INVALID', 'Jooble requires a supported country code, job keywords, and a location.');
    }
    return { country_code: countryCode, keywords, location };
  }
  if (sourceType === 'hacker_news') {
    const threadId = String(payload.story_id ?? existing?.story_id ?? '').trim();
    if (!/^\d{1,12}$/.test(threadId)) {
      throw new AppError(400, 'DISCOVERY_SOURCE_CONFIG_INVALID', 'Hacker News requires a valid Who is Hiring story ID.');
    }
    return { story_id: threadId };
  }
  return {};
}

function validateSourceValues(input, { existing = null, partial = false } = {}) {
  const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const allowed = new Set([
    'source_type', 'company_name', 'board_identifier', 'country', 'source_config',
    'permission_status', 'permission_reference', 'enabled', 'scan_interval_minutes',
    'request_limit_per_run', 'result_limit_per_run', 'retention_days',
  ]);
  if (Object.keys(payload).some((key) => !allowed.has(key))) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE', 'The source contains an unsupported field.');
  }

  const sourceType = payload.source_type ?? existing?.source_type;
  if (!SOURCE_TYPES.has(sourceType)) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_TYPE', 'Choose Greenhouse, Lever, Ashby, RSS, Jooble, or Hacker News.');
  }
  const existingConfig = existing?.source_config && typeof existing.source_config === 'object' ? existing.source_config : {};
  const configInput = payload.source_config === undefined ? existingConfig : payload.source_config;
  if (sourceType === 'rss' && payload.source_config === undefined && !existingConfig.feed_url) {
    throw new AppError(400, 'DISCOVERY_SOURCE_CONFIG_REQUIRED', 'Add the RSS feed URL before saving this source.');
  }
  const config = normalizedSourceConfig(sourceType, configInput, existingConfig);

  let boardIdentifier = payload.board_identifier ?? existing?.board_identifier;
  let sourceKey;
  if (sourceType === 'rss') {
    const digest = crypto.createHash('sha256').update(config.feed_url).digest('hex').slice(0, 32);
    boardIdentifier = `feed-${digest}`;
    sourceKey = `rss:${digest}`;
  } else if (sourceType === 'jooble') {
    boardIdentifier = config.country_code.toLowerCase();
    sourceKey = `jooble:${config.country_code.toLowerCase()}`;
  } else if (sourceType === 'hacker_news') {
    boardIdentifier = config.story_id;
    sourceKey = `hacker_news:${config.story_id}`;
  } else {
    if (typeof boardIdentifier !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(boardIdentifier)) {
      throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_IDENTIFIER', 'The public ATS board identifier is invalid.');
    }
    boardIdentifier = boardIdentifier.trim().toLowerCase();
    sourceKey = `${sourceType}:${boardIdentifier}`;
  }

  const value = {
    source_type: sourceType,
    company_name: payload.company_name ?? existing?.company_name,
    board_identifier: boardIdentifier,
    country: payload.country === undefined ? (existing?.country || null) : payload.country,
    source_config: AUTHORIZED_FEED_SOURCE_TYPES.includes(sourceType) ? config : null,
    permission_status: payload.permission_status ?? existing?.permission_status ?? 'pending_review',
    permission_reference: payload.permission_reference === undefined ? (existing?.permission_reference || null) : payload.permission_reference,
    enabled: payload.enabled === undefined ? Boolean(existing?.enabled) : payload.enabled,
    scan_interval_minutes: payload.scan_interval_minutes ?? existing?.scan_interval_minutes ?? 180,
    request_limit_per_run: payload.request_limit_per_run ?? existing?.request_limit_per_run ?? (sourceType === 'hacker_news' ? 20 : 1),
    result_limit_per_run: payload.result_limit_per_run ?? existing?.result_limit_per_run ?? 100,
    retention_days: payload.retention_days ?? existing?.retention_days ?? settings.defaultSourceRetentionDays,
  };

  if (typeof value.company_name !== 'string' || !value.company_name.trim() || value.company_name.trim().length > 255) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_COMPANY', 'Source name is required and must be 255 characters or fewer.');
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
  if (typeof value.enabled !== 'boolean') throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_ENABLED', 'Enabled must be true or false.');
  if (!Number.isSafeInteger(Number(value.scan_interval_minutes)) || Number(value.scan_interval_minutes) < 60 || Number(value.scan_interval_minutes) > 1440) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_INTERVAL', 'Source scan interval must be between 60 and 1440 minutes.');
  }
  if (!Number.isSafeInteger(Number(value.request_limit_per_run)) || Number(value.request_limit_per_run) < 1 || Number(value.request_limit_per_run) > MAX_SOURCE_REQUESTS_PER_RUN) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_REQUEST_LIMIT', `Requests per run must be between 1 and ${MAX_SOURCE_REQUESTS_PER_RUN}.`);
  }
  if (!Number.isSafeInteger(Number(value.result_limit_per_run)) || Number(value.result_limit_per_run) < 1 || Number(value.result_limit_per_run) > MAX_SOURCE_RESULTS_PER_RUN) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_RESULT_LIMIT', `Results per run must be between 1 and ${MAX_SOURCE_RESULTS_PER_RUN}.`);
  }
  if (!Number.isSafeInteger(Number(value.retention_days)) || Number(value.retention_days) < 1 || Number(value.retention_days) > 3650) {
    throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_RETENTION', 'Retention must be between 1 and 3650 days.');
  }
  value.company_name = value.company_name.trim();
  value.country = typeof value.country === 'string' && value.country.trim() ? value.country.trim() : null;
  value.permission_reference = typeof value.permission_reference === 'string' && value.permission_reference.trim() ? value.permission_reference.trim() : null;
  value.scan_interval_minutes = Number(value.scan_interval_minutes);
  value.request_limit_per_run = Number(value.request_limit_per_run);
  value.result_limit_per_run = Number(value.result_limit_per_run);
  value.retention_days = Number(value.retention_days);
  if (value.permission_status === 'blocked') value.enabled = false;
  if (value.permission_status === 'approved' && !value.permission_reference) {
    throw new AppError(400, 'DISCOVERY_PERMISSION_REFERENCE_REQUIRED', 'Add the reviewed permission basis before approving this source.');
  }
  if (value.permission_status === 'approved' && existing?.discovery_origin === 'tavily_search'
      && existing.board_validation_status !== 'valid') {
    throw new AppError(409, 'DISCOVERY_SOURCE_VALIDATION_REQUIRED', 'Validate this discovered ATS board before approving it.');
  }
  if (value.enabled && (value.permission_status !== 'approved' || !value.permission_reference)) {
    throw new AppError(400, 'DISCOVERY_SOURCE_PERMISSION_REQUIRED', 'A source must have an approved permission basis before it can be enabled.');
  }
  if (partial && !existing) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The discovery source was not found.');

  return {
    ...value,
    source_key: sourceKey,
    base_url: sourceBaseUrl(sourceType, boardIdentifier, existing?.source_type === sourceType ? existing?.base_url : null, config),
  };
}

function normalizeError(error) {
  if (error?.name === 'SequelizeUniqueConstraintError') {
    throw new AppError(409, 'DISCOVERY_SOURCE_ALREADY_EXISTS', 'This source is already registered.');
  }
  throw error;
}

async function listSources() {
  return DiscoverySource.findAll({ include: SOURCE_INCLUDES, order: [['company_name', 'ASC'], ['source_type', 'ASC']] });
}

async function createSource(input) {
  const values = validateSourceValues(input);
  try {
    const source = await DiscoverySource.sequelize.transaction(async (transaction) => {
      const created = await DiscoverySource.create(values, { transaction });
      await DiscoverySourceCheckpoint.create({ source_id: created.id, updated_at: new Date() }, { transaction });
      return created;
    });
    return source.reload({ include: SOURCE_INCLUDES });
  } catch (error) { return normalizeError(error); }
}

async function updateSource(sourceId, input) {
  if (!UUID_PATTERN.test(String(sourceId || ''))) throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_ID', 'The discovery source identifier is invalid.');
  const source = await DiscoverySource.findByPk(sourceId);
  if (!source) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The discovery source was not found.');
  const values = validateSourceValues(input, { existing: source.toJSON(), partial: true });
  const identityChanged = values.source_key !== source.source_key;
  if (identityChanged && await JobObservation.count({ where: { source_id: source.id } }) > 0) {
    throw new AppError(409, 'DISCOVERY_SOURCE_IDENTITY_IMMUTABLE', 'Create a new source to change its feed, ATS board, country, or thread after jobs have been observed.');
  }
  try {
    const updates = { ...values };
    if (identityChanged) {
      updates.permission_status = 'pending_review';
      updates.permission_reference = null;
      updates.enabled = false;
      if (source.discovery_origin === 'tavily_search') {
        updates.board_validation_status = 'not_checked';
        updates.board_validated_at = null;
        updates.board_validation_code = null;
      }
    }
    await source.update(updates);
    return source.reload({ include: SOURCE_INCLUDES });
  } catch (error) { return normalizeError(error); }
}

module.exports = { createSource, listSources, sourceBaseUrl, updateSource, validateSourceValues };
