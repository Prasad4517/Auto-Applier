'use strict';

const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');
const settings = require('../../config/discovery-settings');

const robotsCache = new Map();
const ROBOTS_CACHE_TTL_MS = 60 * 60 * 1000;
const USER_AGENT = 'AutoApplierDiscovery/1.0 (+https://auto-applier.local)';
const TRACKING_QUERY_PARAMS = new Set([
  'dclid', 'fbclid', 'gclid', 'igshid', 'mc_cid', 'mc_eid', 'msclkid',
]);

class ContentExtractionError extends Error {
  constructor(code) {
    super('The public source page could not be retrieved safely.');
    this.name = 'ContentExtractionError';
    this.code = code;
  }
}

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return settings.blockedHosts.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

function isAllowedSourceHost(hostname, allowedHosts = settings.allowedSourceHosts) {
  const host = hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return allowedHosts.some((allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`));
}

function normalizeSourceUrl(value) {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || TRACKING_QUERY_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  return url.toString();
}

function isPublicIpv4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || b === 168)) return false;
  if (a === 192 && b === 88 && parts[2] === 99) return false;
  if (a === 192 && b === 0 && parts[2] === 2) return false;
  if (a === 198 && b === 51 && parts[2] === 100) return false;
  if (a === 203 && b === 0 && parts[2] === 113) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}

function isPublicIpv6(address) {
  const value = address.toLowerCase().split('%')[0];
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7);
    return net.isIP(mapped) === 4 && isPublicIpv4(mapped);
  }
  if (value === '::' || value === '::1') return false;
  if (/^(fc|fd)/.test(value)) return false;
  if (/^fe[89ab]/.test(value)) return false;
  if (/^ff/.test(value)) return false;
  if (/^2001:0000(?::|$)/.test(value) || /^2002(?::|$)/.test(value) || /^64:ff9b(?::|$)/.test(value)) return false;
  const firstHextet = Number.parseInt(value.split(':')[0] || '0', 16);
  if (!Number.isInteger(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) return false;
  if (/^2001:db8(?::|$)/.test(value)) return false;
  return true;
}

async function assertPublicHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new ContentExtractionError('SOURCE_HOST_BLOCKED');
  }
  const addressType = net.isIP(host);
  if (addressType === 4 && !isPublicIpv4(host)) throw new ContentExtractionError('SOURCE_HOST_BLOCKED');
  if (addressType === 6 && !isPublicIpv6(host)) throw new ContentExtractionError('SOURCE_HOST_BLOCKED');
  if (addressType) return { address: host, family: addressType };

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new ContentExtractionError('SOURCE_DNS_FAILED');
  }
  if (addresses.length === 0 || addresses.some(({ address, family }) => (
    family === 4 ? !isPublicIpv4(address) : !isPublicIpv6(address)
  ))) {
    throw new ContentExtractionError('SOURCE_HOST_BLOCKED');
  }
  return addresses[0];
}

function validateUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ContentExtractionError('SOURCE_URL_INVALID');
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isBlockedHost(url.hostname)) {
    throw new ContentExtractionError(isBlockedHost(url.hostname) ? 'SOURCE_TERMS_RESTRICTED' : 'SOURCE_URL_BLOCKED');
  }
  if (!isAllowedSourceHost(url.hostname)) throw new ContentExtractionError('SOURCE_HOST_NOT_APPROVED');
  return url;
}

async function getRobotsPolicy(url) {
  const origin = url.origin;
  const cached = robotsCache.get(origin);
  if (cached && cached.expiresAt > Date.now()) return cached.policy;

  let policy = { allowed: true, rules: [] };
  try {
    const response = await requestHttps(new URL('/robots.txt', origin), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain', 'Accept-Encoding': 'identity' },
      timeoutMs: Math.min(settings.requestTimeoutMs, 8000),
    });
    if (response.statusCode === 404 || response.statusCode === 410) {
      response.resume();
      policy = { allowed: true, rules: [] };
    } else if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume();
      policy = { allowed: false, rules: [] };
    } else {
      const source = await readLimitedText(response, 128 * 1024);
      policy = parseRobots(source, 'autoapplierdiscovery');
    }
  } catch {
    policy = { allowed: false, rules: [] };
  }
  robotsCache.set(origin, { policy, expiresAt: Date.now() + ROBOTS_CACHE_TTL_MS });
  return policy;
}

async function readLimitedText(response, maximumBytes) {
  const chunks = [];
  let total = 0;
  for await (const value of response) {
    total += value.byteLength;
    if (total > maximumBytes) {
      response.destroy();
      throw new ContentExtractionError('ROBOTS_FILE_TOO_LARGE');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseRobots(source, userAgent = '*') {
  const groups = [];
  let group = null;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'user-agent') {
      if (!group || group.hasRules) {
        group = { agents: [], rules: [], hasRules: false };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && group && value) {
      group.rules.push({ allow: key === 'allow', path: value });
      group.hasRules = true;
    }
  }
  const agent = userAgent.toLowerCase();
  const matchingGroups = groups.filter((item) => item.agents.some((candidate) => candidate !== '*' && agent.includes(candidate)));
  const longestAgent = matchingGroups.reduce((longest, item) => Math.max(longest, ...item.agents.map((candidate) => candidate.length)), 0);
  const selectedGroups = longestAgent > 0
    ? matchingGroups.filter((item) => item.agents.some((candidate) => candidate.length === longestAgent))
    : groups.filter((item) => item.agents.includes('*'));
  const rules = selectedGroups.flatMap((item) => item.rules);
  return { allowed: true, rules };
}

function robotsAllows(policy, path) {
  if (!policy.allowed) return false;
  const matchingRules = policy.rules.filter(({ path: rule }) => {
    if (rule === '/') return true;
    const escaped = rule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\$/g, '$');
    return new RegExp(`^${escaped}`).test(path);
  }).sort((left, right) => right.path.length - left.path.length || Number(right.allow) - Number(left.allow));
  return matchingRules.length === 0 || matchingRules[0].allow;
}

async function requestPage(url) {
  const policy = await getRobotsPolicy(url);
  if (!robotsAllows(policy, `${url.pathname}${url.search}`)) {
    throw new ContentExtractionError('SOURCE_ROBOTS_DENIED');
  }
  return requestHttps(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml;q=0.9',
      'Accept-Encoding': 'identity',
    },
    timeoutMs: settings.requestTimeoutMs,
  });
}

async function requestHttps(url, { headers, timeoutMs }) {
  const pinnedAddress = await assertPublicHost(url.hostname);
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: 'GET',
      headers,
      timeout: timeoutMs,
      lookup: (_hostname, _options, callback) => callback(null, pinnedAddress.address, pinnedAddress.family),
    }, resolve);
    request.once('timeout', () => request.destroy(new ContentExtractionError('SOURCE_TIMEOUT')));
    request.once('error', (error) => reject(error instanceof ContentExtractionError ? error : new ContentExtractionError('SOURCE_FETCH_FAILED')));
    request.end();
  });
}

async function fetchHtml(sourceUrl) {
  let current = validateUrl(sourceUrl);
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await requestPage(current);
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      if (redirects === 3) {
        response.resume();
        throw new ContentExtractionError('SOURCE_REDIRECT_LIMIT');
      }
      const location = response.headers.location;
      if (!location) {
        response.resume();
        throw new ContentExtractionError('SOURCE_REDIRECT_INVALID');
      }
      response.resume();
      current = validateUrl(new URL(location, current).toString());
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume();
      throw new ContentExtractionError('SOURCE_HTTP_ERROR');
    }
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      response.resume();
      throw new ContentExtractionError('SOURCE_NOT_HTML');
    }
    const declaredLength = Number(response.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > settings.maxPageBytes) {
      response.destroy();
      throw new ContentExtractionError('SOURCE_TOO_LARGE');
    }
    if (!response.readable) throw new ContentExtractionError('SOURCE_EMPTY');
    const chunks = [];
    let total = 0;
    for await (const value of response) {
      total += value.byteLength;
      if (total > settings.maxPageBytes) {
        response.destroy();
        throw new ContentExtractionError('SOURCE_TOO_LARGE');
      }
      chunks.push(Buffer.from(value));
    }
    return { html: Buffer.concat(chunks).toString('utf8'), finalUrl: current };
  }
  throw new ContentExtractionError('SOURCE_REDIRECT_LIMIT');
}

async function fetchSourceDocument(sourceUrl, { acceptedContentTypes = [], maxBytes = settings.maxPageBytes } = {}) {
  let current = validateUrl(sourceUrl);
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await requestPage(current);
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      if (redirects === 3) {
        response.resume();
        throw new ContentExtractionError('SOURCE_REDIRECT_LIMIT');
      }
      const location = response.headers.location;
      if (!location) {
        response.resume();
        throw new ContentExtractionError('SOURCE_REDIRECT_INVALID');
      }
      response.resume();
      current = validateUrl(new URL(location, current).toString());
      continue;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume();
      throw new ContentExtractionError('SOURCE_HTTP_ERROR');
    }
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (acceptedContentTypes.length > 0 && !acceptedContentTypes.some((type) => contentType.includes(type))) {
      response.resume();
      throw new ContentExtractionError('SOURCE_CONTENT_TYPE_UNSUPPORTED');
    }
    const declaredLength = Number(response.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      response.destroy();
      throw new ContentExtractionError('SOURCE_TOO_LARGE');
    }
    const chunks = [];
    let total = 0;
    for await (const value of response) {
      total += value.byteLength;
      if (total > maxBytes) {
        response.destroy();
        throw new ContentExtractionError('SOURCE_TOO_LARGE');
      }
      chunks.push(Buffer.from(value));
    }
    return { text: Buffer.concat(chunks).toString('utf8'), finalUrl: current.toString() };
  }
  throw new ContentExtractionError('SOURCE_REDIRECT_LIMIT');
}

function decodeEntities(text) {
  const common = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
    rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', copy: '©', reg: '®',
  };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity.startsWith('#x')) {
      const point = Number.parseInt(entity.slice(2), 16);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    }
    if (entity.startsWith('#')) {
      const point = Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    }
    return common[entity.toLowerCase()] || match;
  });
}

function extractHtmlText(html) {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|form|nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .trim()
    .slice(0, settings.maxPageTextCharacters);
}

function readMeta(html, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<meta\\b[^>]*(?:name|property)=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`, 'i').exec(html)
    || new RegExp(`<meta\\b[^>]*content=["']([^"']*)["'][^>]*(?:name|property)=["']${escaped}["'][^>]*>`, 'i').exec(html);
  return match ? decodeEntities(match[1]).trim() : '';
}

function canonicalUrl(html, fallbackUrl) {
  const match = /<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i.exec(html)
    || /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']canonical["'][^>]*>/i.exec(html);
  if (!match) return fallbackUrl;
  try {
    const canonical = new URL(decodeEntities(match[1]), fallbackUrl);
    return canonical.protocol === 'https:' && canonical.origin === new URL(fallbackUrl).origin
      ? canonical.toString()
      : fallbackUrl;
  } catch {
    return fallbackUrl;
  }
}

function parseJobPostingJsonLd(html) {
  const scripts = [];
  for (const match of String(html || '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = /\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i.test(match[1]);
    if (type) scripts.push(match[2]);
    if (scripts.length >= 20) break;
  }
  const output = [];
  function visit(value, evidence) {
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 50)) visit(item, evidence);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.some((type) => typeof type === 'string' && type.toLowerCase().split(/[\/#]/).at(-1) === 'jobposting')) {
      output.push({ data: value, evidence: evidence.slice(0, 20000) });
    }
    if (Array.isArray(value['@graph'])) visit(value['@graph'], evidence);
  }
  for (const script of scripts) {
    const json = script.trim();
    if (!json || json.length > 20000) continue;
    try { visit(JSON.parse(json), json); } catch { /* Invalid structured data is ignored. */ }
  }
  return output.slice(0, 20);
}

async function extractPageContent(sourceUrl) {
  const { html, finalUrl } = await fetchHtml(sourceUrl);
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decodeEntities((titleMatch?.[1] || readMeta(html, 'og:title')).replace(/<[^>]+>/g, ' ').trim()).slice(0, 500);
  const description = readMeta(html, 'description') || readMeta(html, 'og:description');
  const canonical = normalizeSourceUrl(canonicalUrl(html, finalUrl));
  const text = extractHtmlText(html);
  if (text.length < 120) throw new ContentExtractionError('SOURCE_TEXT_TOO_SHORT');
  return { canonicalUrl: canonical, title, metaDescription: description.slice(0, 2000), text, structuredJobs: parseJobPostingJsonLd(html) };
}

module.exports = {
  ContentExtractionError,
  extractPageContent,
  fetchSourceDocument,
  isAllowedSourceHost,
  isBlockedHost,
  normalizeSourceUrl,
  parseJobPostingJsonLd,
};
