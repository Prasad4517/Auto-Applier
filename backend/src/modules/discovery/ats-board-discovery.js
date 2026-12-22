'use strict';

const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const { DiscoverySource, DiscoverySourceCheckpoint, DiscoverySearchResult } = require('../../models');
const { assertBoardIdentifier, fetchJson } = require('./providers/provider-utils');

const ATS_HOSTS = Object.freeze({
  greenhouse: new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io']),
  lever: new Set(['jobs.lever.co', 'jobs.eu.lever.co']),
  ashby: new Set(['jobs.ashbyhq.com']),
});

function companyNameFromIdentifier(identifier) {
  return identifier
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((word) => word ? `${word[0].toUpperCase()}${word.slice(1)}` : '')
    .join(' ')
    .slice(0, 255);
}

function detectAtsBoardCandidate(value) {
  if (typeof value !== 'string') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const sourceType = Object.entries(ATS_HOSTS).find(([, hosts]) => hosts.has(host))?.[0];
  if (!sourceType) return null;

  let boardIdentifier;
  try {
    boardIdentifier = decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] || '');
  } catch {
    return null;
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(boardIdentifier)) return null;
  boardIdentifier = boardIdentifier.toLowerCase();
  const publicHost = sourceType === 'lever' && host === 'jobs.eu.lever.co'
    ? 'jobs.eu.lever.co'
    : sourceType === 'greenhouse'
      ? 'job-boards.greenhouse.io'
      : sourceType === 'ashby'
        ? 'jobs.ashbyhq.com'
        : 'jobs.lever.co';
  return {
    source_type: sourceType,
    board_identifier: boardIdentifier,
    company_name: companyNameFromIdentifier(boardIdentifier),
    base_url: `https://${publicHost}/${encodeURIComponent(boardIdentifier)}`,
  };
}

function isLeverEuBoard(source) {
  try {
    return new URL(source?.base_url).hostname.toLowerCase() === 'jobs.eu.lever.co';
  } catch {
    return false;
  }
}

function boardProbeUrl(source) {
  const board = assertBoardIdentifier(source?.board_identifier, source?.source_type || 'ats');
  switch (source.source_type) {
    case 'greenhouse':
      return new URL(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
    case 'lever':
      return new URL(`https://${isLeverEuBoard(source) ? 'api.eu.lever.co' : 'api.lever.co'}/v0/postings/${encodeURIComponent(board)}?mode=json`);
    case 'ashby':
      return new URL(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
    default:
      throw new AppError(400, 'INVALID_DISCOVERY_SOURCE_TYPE', 'Choose Greenhouse, Lever, or Ashby.');
  }
}

function hasExpectedBoardShape(sourceType, payload) {
  if (sourceType === 'lever') return Array.isArray(payload);
  return Array.isArray(payload?.jobs);
}

async function probeAtsBoard(source, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  if (source.source_type === 'ashby' && !String(source.permission_reference || '').trim()) {
    return { status: 'permission_required', code: 'SOURCE_PERMISSION_REQUIRED' };
  }
  try {
    const payload = await fetchJson(boardProbeUrl(source), {
      provider: source.source_type,
      fetchImpl,
      timeoutMs,
    });
    return hasExpectedBoardShape(source.source_type, payload)
      ? { status: 'valid', code: null }
      : { status: 'invalid', code: 'SOURCE_INVALID_RESPONSE' };
  } catch (error) {
    return {
      status: error?.retryable ? 'failed' : 'invalid',
      code: typeof error?.code === 'string' ? error.code.slice(0, 64) : 'SOURCE_PROBE_FAILED',
    };
  }
}

function createAtsBoardDiscoveryService({
  sourceModel = DiscoverySource,
  checkpointModel = DiscoverySourceCheckpoint,
  resultModel = DiscoverySearchResult,
  fetchImpl = fetch,
  timeoutMs = 15000,
  now = () => new Date(),
} = {}) {
  async function enqueueResult(result) {
    const candidate = detectAtsBoardCandidate(result.result_url);
    const at = now();
    const sequelize = sourceModel.sequelize;
    if (!sequelize?.transaction) throw new TypeError('ATS board discovery needs a transactional source model.');

    return sequelize.transaction(async (transaction) => {
      const lockedResult = await resultModel.findByPk(result.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!lockedResult || lockedResult.board_candidate_processed_at) return { created: false, ignored: true };

      let source = null;
      let created = false;
      if (candidate) {
        const sourceKey = `${candidate.source_type}:${candidate.board_identifier}`;
        [source, created] = await sourceModel.findOrCreate({
          where: { source_key: sourceKey },
          defaults: {
            ...candidate,
            source_key: sourceKey,
              base_url: candidate.base_url,
            permission_status: 'pending_review',
            permission_reference: null,
            discovery_origin: 'tavily_search',
            discovered_from_search_result_id: lockedResult.id,
            board_validation_status: 'not_checked',
            enabled: false,
            scan_interval_minutes: 180,
          },
          transaction,
        });
        if (created) {
          await checkpointModel.create({ source_id: source.id, updated_at: at }, { transaction });
        }
      }
      await lockedResult.update({ board_candidate_processed_at: at }, { transaction });
      return { created, ignored: !candidate, source };
    });
  }

  async function validateSourceBoard(sourceId) {
    const source = await sourceModel.findByPk(sourceId);
    if (!source) throw new AppError(404, 'DISCOVERY_SOURCE_NOT_FOUND', 'The discovery source was not found.');
    if (source.permission_status === 'blocked') {
      throw new AppError(409, 'DISCOVERY_SOURCE_BLOCKED', 'A blocked source cannot be probed.');
    }
    if (source.board_validation_status === 'valid') return source;

    const result = await probeAtsBoard(source, { fetchImpl, timeoutMs });
    await source.update({
      board_validation_status: result.status,
      board_validated_at: result.status === 'permission_required' ? null : now(),
      board_validation_code: result.code,
    });
    return source;
  }

  async function discoverNewCandidates({ limit = 10 } = {}) {
    const boundedLimit = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 10, 50));
    const results = await resultModel.findAll({
      where: { provider: 'tavily', result_type: 'ats_board', board_candidate_processed_at: { [Op.is]: null } },
      order: [['first_seen_at', 'ASC']],
      limit: boundedLimit,
    });
    let candidatesCreated = 0;
    let resultsProcessed = 0;
    for (const result of results) {
      const outcome = await enqueueResult(result);
      if (!outcome.ignored) resultsProcessed += 1;
      if (outcome.created) candidatesCreated += 1;
    }

    const pending = await sourceModel.findAll({
      where: { discovery_origin: 'tavily_search', board_validation_status: 'not_checked' },
      order: [['created_at', 'ASC']],
      limit: boundedLimit,
    });
    const validations = { valid: 0, invalid: 0, failed: 0, permission_required: 0 };
    for (const source of pending) {
      const validated = await validateSourceBoard(source.id);
      validations[validated.board_validation_status] += 1;
    }
    return { resultsProcessed, candidatesCreated, validations };
  }

  return { discoverNewCandidates, validateSourceBoard };
}

const atsBoardDiscoveryService = createAtsBoardDiscoveryService();

module.exports = {
  ATS_HOSTS,
  boardProbeUrl,
  companyNameFromIdentifier,
  createAtsBoardDiscoveryService,
  detectAtsBoardCandidate,
  hasExpectedBoardShape,
  probeAtsBoard,
  validateDiscoveredBoard: atsBoardDiscoveryService.validateSourceBoard,
  discoverNewAtsBoardCandidates: atsBoardDiscoveryService.discoverNewCandidates,
};
