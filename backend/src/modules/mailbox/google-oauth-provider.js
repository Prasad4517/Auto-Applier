'use strict';

const { OAuth2Client } = require('google-auth-library');

class GoogleOAuthProviderError extends Error {
  constructor(code = 'GOOGLE_OAUTH_FAILED') {
    super('Google authorization could not be completed.');
    this.name = 'GoogleOAuthProviderError';
    this.code = code;
  }
}

class GoogleMailSendError extends Error {
  constructor(code, { retryable = false, ambiguous = false, requiresReconnect = false, retryAfterMs = null } = {}) {
    super('The Gmail API could not confirm application delivery.');
    this.name = 'GoogleMailSendError';
    this.code = code;
    this.retryable = retryable;
    this.ambiguous = ambiguous;
    this.requiresReconnect = requiresReconnect;
    this.retryAfterMs = retryAfterMs;
  }
}

function classifySendError(error) {
  const status = Number(error?.response?.status || error?.status || 0);
  const reasons = error?.response?.data?.error?.errors?.map((item) => item.reason).filter(Boolean) || [];
  const rateLimited = status === 429 || (status === 403 && reasons.some((reason) => ['rateLimitExceeded', 'userRateLimitExceeded'].includes(reason)));
  if (rateLimited) {
    const retryAfter = Number(error?.response?.headers?.['retry-after']);
    return new GoogleMailSendError('GMAIL_RATE_LIMITED', {
      retryable: true,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
    });
  }
  if (status === 401) return new GoogleMailSendError('GMAIL_REAUTH_REQUIRED', { requiresReconnect: true });
  if (status >= 500 || status === 0) return new GoogleMailSendError('GMAIL_DELIVERY_UNKNOWN', { ambiguous: true });
  return new GoogleMailSendError(status === 403 ? 'GMAIL_ACCOUNT_POLICY_BLOCKED' : 'GMAIL_PROVIDER_REJECTED');
}

function createGoogleOAuthProvider({ settings, OAuth2ClientClass = OAuth2Client }) {
  function createClient() {
    return new OAuth2ClientClass(settings.clientId, settings.clientSecret, settings.redirectUri);
  }

  return Object.freeze({
    async createAuthorizationRequest(state) {
      try {
        const client = createClient();
        const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
        if (typeof codeVerifier !== 'string' || codeVerifier.length < 43 || typeof codeChallenge !== 'string' || codeChallenge.length < 43) {
          throw new GoogleOAuthProviderError('GOOGLE_PKCE_UNAVAILABLE');
        }
        const authorizationUrl = client.generateAuthUrl({
          access_type: 'offline',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          include_granted_scopes: false,
          prompt: 'consent',
          redirect_uri: settings.redirectUri,
          response_type: 'code',
          scope: settings.requiredScopes,
          state,
        });
        return { authorizationUrl, codeVerifier };
      } catch {
        throw new GoogleOAuthProviderError();
      }
    },

    async exchangeCode(code, codeVerifier) {
      try {
        const client = createClient();
        const { tokens } = await client.getToken({
          code,
          codeVerifier,
          redirect_uri: settings.redirectUri,
        });
        if (!tokens?.access_token || !tokens.id_token || !Number.isFinite(tokens.expiry_date)) {
          throw new GoogleOAuthProviderError('GOOGLE_TOKEN_RESPONSE_INVALID');
        }

        const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: settings.clientId });
        const identity = ticket.getPayload();
        if (!identity?.sub || typeof identity.email !== 'string' || identity.email_verified !== true) {
          throw new GoogleOAuthProviderError('GOOGLE_IDENTITY_UNVERIFIED');
        }

        const tokenInfo = await client.getTokenInfo(tokens.access_token);
        const scopes = Array.isArray(tokenInfo?.scopes) ? tokenInfo.scopes : [];
        if (tokenInfo?.aud !== settings.clientId || !scopes.includes(settings.sendScope)) {
          throw new GoogleOAuthProviderError('GOOGLE_SCOPE_INSUFFICIENT');
        }

        return {
          accessToken: tokens.access_token,
          email: identity.email.trim().toLowerCase(),
          expiryDate: tokens.expiry_date,
          googleSubject: identity.sub,
          refreshToken: tokens.refresh_token || null,
          scopes,
        };
      } catch (error) {
        if (error instanceof GoogleOAuthProviderError) throw error;
        throw new GoogleOAuthProviderError();
      }
    },

    async revokeToken(token) {
      if (!token) return;
      try {
        await createClient().revokeToken(token);
      } catch {
        throw new GoogleOAuthProviderError('GOOGLE_REVOCATION_UNCONFIRMED');
      }
    },

    async sendRawMessage(credentials, rawMessage) {
      try {
        const client = createClient();
        client.setCredentials({
          access_token: credentials.accessToken,
          refresh_token: credentials.refreshToken,
          expiry_date: credentials.expiryDate,
        });
        const response = await client.request({
          url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          data: { raw: rawMessage },
          timeout: 30000,
        });
        const messageId = response?.data?.id;
        if (typeof messageId !== 'string' || !messageId) {
          throw new GoogleMailSendError('GMAIL_DELIVERY_UNKNOWN', { ambiguous: true });
        }
        return {
          messageId,
          accessToken: client.credentials?.access_token || credentials.accessToken,
          refreshToken: client.credentials?.refresh_token || credentials.refreshToken,
          expiryDate: Number(client.credentials?.expiry_date) || credentials.expiryDate,
        };
      } catch (error) {
        if (error instanceof GoogleMailSendError) throw error;
        throw classifySendError(error);
      }
    },
  });
}

module.exports = { GoogleMailSendError, GoogleOAuthProviderError, classifySendError, createGoogleOAuthProvider };
