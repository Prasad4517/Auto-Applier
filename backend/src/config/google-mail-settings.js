'use strict';

const authSettings = require('./auth-settings');

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const GOOGLE_IDENTITY_SCOPES = ['openid', 'email'];
const REQUIRED_SCOPES = [GMAIL_SEND_SCOPE, ...GOOGLE_IDENTITY_SCOPES];

function parseBoolean(name, defaultValue = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defaultValue;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} must be true or false.`);
}

function parseEncryptionKeys(rawValue) {
  if (!rawValue) return {};
  let parsed;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    throw new Error('GMAIL_TOKEN_ENCRYPTION_KEYS must be a JSON object of key IDs to base64 keys.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GMAIL_TOKEN_ENCRYPTION_KEYS must be a JSON object of key IDs to base64 keys.');
  }

  const keys = {};
  for (const [keyId, encodedKey] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId) || typeof encodedKey !== 'string') {
      throw new Error('GMAIL_TOKEN_ENCRYPTION_KEYS contains an invalid key entry.');
    }
    const key = Buffer.from(encodedKey, 'base64');
    if (key.length !== 32 || key.toString('base64').replace(/=+$/, '') !== encodedKey.replace(/=+$/, '')) {
      throw new Error(`GMAIL_TOKEN_ENCRYPTION_KEYS entry ${keyId} must be a 32-byte base64 key.`);
    }
    keys[keyId] = key;
  }
  return keys;
}

function validateRedirectUri(value, nodeEnvironment) {
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('GMAIL_OAUTH_REDIRECT_URI must be a valid HTTP or HTTPS URL.');
  }
  const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(nodeEnvironment !== 'production' && localHttp))
    || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('GMAIL_OAUTH_REDIRECT_URI must be HTTPS, except for a local development callback, and must not contain credentials, query, or fragment values.');
  }
  return parsed.toString();
}

const nodeEnvironment = process.env.NODE_ENV || 'development';
const enabled = parseBoolean('GMAIL_OAUTH_ENABLED');
const clientId = process.env.GMAIL_OAUTH_CLIENT_ID || '';
const clientSecret = process.env.GMAIL_OAUTH_CLIENT_SECRET || '';
const redirectUri = validateRedirectUri(process.env.GMAIL_OAUTH_REDIRECT_URI || '', nodeEnvironment);
const encryptionKeys = parseEncryptionKeys(process.env.GMAIL_TOKEN_ENCRYPTION_KEYS || '');
const activeEncryptionKeyId = process.env.GMAIL_TOKEN_ACTIVE_KEY_ID || '';
const consentPolicyVersion = process.env.GMAIL_AUTO_SEND_CONSENT_VERSION || 'auto-send-v2';
const dailySendCap = Number(process.env.GMAIL_AUTO_SEND_DAILY_CAP || 10);
const weeklySendCap = Number(process.env.GMAIL_AUTO_SEND_WEEKLY_CAP || 40);

if (!/^[A-Za-z0-9._-]{1,64}$/.test(consentPolicyVersion)) {
  throw new Error('GMAIL_AUTO_SEND_CONSENT_VERSION must contain 1 to 64 letters, digits, dots, underscores, or hyphens.');
}
if (!Number.isSafeInteger(dailySendCap) || dailySendCap < 1 || dailySendCap > 100) {
  throw new Error('GMAIL_AUTO_SEND_DAILY_CAP must be an integer between 1 and 100.');
}
if (!Number.isSafeInteger(weeklySendCap) || weeklySendCap < dailySendCap || weeklySendCap > 500) {
  throw new Error('GMAIL_AUTO_SEND_WEEKLY_CAP must be an integer at least as large as the daily cap and no greater than 500.');
}

const configured = Boolean(clientId && clientSecret && redirectUri && activeEncryptionKeyId && encryptionKeys[activeEncryptionKeyId]);
if (enabled && !configured) {
  throw new Error('GMAIL_OAUTH_ENABLED=true requires the OAuth client ID, client secret, redirect URI, and active token encryption key to be configured.');
}

module.exports = Object.freeze({
  enabled,
  configured,
  clientId,
  clientSecret,
  redirectUri,
  encryptionKeys,
  activeEncryptionKeyId,
  consentPolicyVersion,
  dailySendCap,
  weeklySendCap,
  requiredScopes: REQUIRED_SCOPES,
  sendScope: GMAIL_SEND_SCOPE,
  frontendSettingsUrl: `${authSettings.frontendUrl}/settings`,
  oauthAttemptLifetimeMs: 10 * 60 * 1000,
});
