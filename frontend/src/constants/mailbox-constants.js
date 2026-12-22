export const SETTINGS_SECTION_EMAIL = 'email'
export const GMAIL_SETTINGS_URL = `/settings?section=${SETTINGS_SECTION_EMAIL}`
export const GMAIL_STATUS_POLL_INTERVAL_MS = 60_000
export const GOOGLE_AUTHORIZATION_ORIGIN = 'https://accounts.google.com'

export const GMAIL_CONNECTION_STATES = Object.freeze({
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  REAUTH_REQUIRED: 'reauth_required',
})

export const GMAIL_CONSENT_STATES = Object.freeze({
  ACTIVE: 'active',
  PAUSED: 'paused',
  STALE: 'stale',
  BLOCKED: 'blocked',
})

export const GMAIL_OUTCOMES = Object.freeze({
  connected: 'Gmail was connected successfully.',
  denied: 'Google access was cancelled. Gmail was not connected.',
  expired: 'The Gmail connection attempt expired. Start again when ready.',
  invalid_state: 'The Gmail connection could not be verified. Start a new connection.',
  insufficient_scope: 'Google did not grant the required send permission. Review the requested access and try again.',
  refresh_token_missing: 'Google did not provide durable Gmail access. Disconnect and try connecting again with consent.',
  unavailable: 'Gmail connection is not enabled on this server.',
  invalid_user: 'Your account session could not be verified. Sign in again and reconnect Gmail.',
  error: 'Gmail could not be connected. Please try again.',
})
