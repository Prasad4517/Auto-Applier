# Authentication setup

The auth implementation uses the existing JavaScript API and Sequelize models. It does not apply migrations during application startup.

## Apply the migration manually

After the existing users migration has been applied, apply `src/migrations/20261220135926952-add-auth-verification-and-session-tables.js` using the project's normal Sequelize migration process. It adds `users.email_verified_at` and creates `auth_tokens` and `user_sessions`. Do not start signup or sign-in requests until the migration has been applied.

To check migration state without changing the database, run `npm run db:migrate:status`. A missing `email_verified_at`, `auth_tokens`, or `user_sessions` object is a schema setup problem; keep that as a server error and apply the pending migration rather than converting it to an invalid-credentials response. Unknown email addresses return the same generic 401 response as incorrect passwords.

## Configure email and secrets

Set `GMAIL_USER` to the application administrator's Gmail address and `GMAIL_APP_PASSWORD` to an App Password generated for that same Google account. The current development sender is `prasadwaghmare38@gmail.com`. Keep the App Password in the ignored local `.env`; never put it in source control or frontend configuration. Google requires 2-Step Verification for App Passwords. The service removes spaces from Google's displayed 16-character password before connecting.

The default SMTP transport is Gmail at `smtp.gmail.com:465` with TLS. `SMTP_HOST`, `SMTP_PORT`, and `SMTP_SECURE` can select another SMTP server without changing email templates or authentication code. Run `npm run email:check` from `backend` to verify SMTP credentials and connection without sending a message. Email sending is exposed through the reusable `sendEmail({ to, subject, html, text })` service. A future per-user mail integration can inject a user-authorized transport into a separate email service instance; do not use the administrator App Password to send as users or add an unrestricted send endpoint.

In production, also set `JWT_ACCESS_SECRET` to a randomly generated secret with at least 32 bytes. For example:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set `FRONTEND_URL` and `CORS_ORIGINS` to the deployed frontend URL. When the frontend and API are on different sites, use `COOKIE_SAME_SITE=none` and HTTPS so the refresh cookie can be sent securely. `COOKIE_SECURE=true` is also available for HTTPS development environments.

## Signup and email verification

Signup stores the unverified user and its hashed verification token in one MariaDB transaction. It then asks the SMTP service to deliver the link. Email delivery cannot participate in the MariaDB transaction, so SMTP failure does not turn a committed account into a signup failure. Signup returns `201` with `verificationEmailStatus: "accepted"` or `"unavailable"`; the page explains the matching state and offers resend. Sign-in remains blocked until the user confirms the link and `email_verified_at` is set. The development resend response also reports whether SMTP accepted the message or no send was attempted; production keeps the generic response to avoid exposing account existence.

SMTP acceptance confirms the server accepted the message for delivery; it does not guarantee inbox placement. Check spam and Gmail account security settings if a message is missing.

If the API runs behind a reverse proxy, set `TRUST_PROXY_HOPS` to the exact number of trusted proxies in front of Express (commonly `1`). Leave it at `0` when clients connect directly.

SQL query logging is off by default because query text can contain email addresses. Set `DB_LOGGING=true` only for short local debugging sessions; it is ignored in production.

## Gmail connection and automatic applications

Phase 4 adds send-only Gmail OAuth and a separate standing consent. Phase 5 adds automatically generated application messages, a durable outbox, and a background sender. There is no per-message approval step: generation and send require both the user's Gmail authorization and current automatic-send consent.

1. Enable the Gmail API in a Google Cloud project and create a **Web application** OAuth client. Add the exact callback `http://localhost:5000/api/email/google/callback` to Authorized redirect URIs for local development.
2. Configure the Google OAuth consent screen and add each development Gmail account as a test user. `gmail.send` is a sensitive scope. Google may show an unverified-app warning before verification. External apps in Testing mode issue refresh tokens that expire after seven days; expect to reconnect during development. Production use requires completing Google's applicable OAuth verification.
3. Generate an independent 32-byte key for mailbox-token encryption:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

4. Put `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, and `GMAIL_TOKEN_ENCRYPTION_KEYS={"v1":"<generated-key>"}` in the private backend `.env`; set `GMAIL_TOKEN_ACTIVE_KEY_ID=v1`, the callback URI, and finally `GMAIL_OAUTH_ENABLED=true`. Never put these values in frontend configuration or logs.
5. Apply migrations in order, including `20261222210000000-add-gmail-oauth-and-consent.js` and `20261222220000000-add-personalized-application-outbox.js`, then restart the API. The server verifies the consent, resume-ownership, and outbox schema before starting workers.

The authorization requests `gmail.send`, `openid`, and `email`. The identity scopes verify and display the account the user connected; the implementation does not request mailbox-reading access. Access and refresh tokens are AES-256-GCM encrypted in MariaDB. Encryption keys are selected by key ID so old keys can remain available during rotation. Keep every key ID needed by stored records in the key map; do not remove an old key until every record encrypted with it has been re-encrypted or its Gmail connection has been removed.

The Settings screen treats Gmail connection and automatic-send consent separately. Consent selects the exact completed, malware-clean resume to attach, shows the current policy version and caps (default: 10 applications per day and 40 per week), and explains that individual messages will not be presented for approval. Users can pause, resume, withdraw, or disconnect. Pausing, withdrawing, disconnecting, or switching Google accounts cancels queued messages; a Gmail API request already in progress may complete. Disconnect clears local credentials and attempts Google revocation; the UI reports if remote revocation could not be confirmed.

The application worker is disabled by default. Set `AUTO_APPLICATIONS_ENABLED=false` until OAuth is configured and the current migration is applied. Enabling it requires `GMAIL_OAUTH_ENABLED=true`, valid OAuth credentials, and the active token-encryption key. The worker checks strict match status, 48-hour timestamp freshness, verified source email evidence, job risk, application deadline, duplicate review state, user verification, consent, Gmail send scope, selected-resume ownership/scan, and rolling user caps before queueing and again before sending. It stores only an AES-256-GCM encrypted message snapshot and a resume hash in the outbox. Portal applications are never sent by email. Ambiguous Gmail responses become `delivery_unknown` and are not retried; only explicit rate limits are retried. “Accepted by Gmail” means the API accepted the message, not that it reached the recipient's inbox.

Configure worker settings through `AUTO_APPLICATION_WORKER_POLL_MS`, `AUTO_APPLICATION_USERS_PER_CYCLE`, `AUTO_APPLICATION_JOBS_PER_USER_CYCLE`, `AUTO_APPLICATION_MIN_MATCH_SCORE`, `AUTO_APPLICATION_MAX_SEND_ATTEMPTS`, `AUTO_APPLICATION_SEND_LEASE_MS`, `AUTO_APPLICATION_MAX_ATTACHMENT_BYTES`, and `AUTO_APPLICATION_MAX_JOB_AGE_HOURS`. Keep the worker disabled when using synthetic or test profiles. The application list is available at `GET /api/applications` and reports queued, sending, retry, sent, failed, cancelled, or unknown delivery state.

Authenticated API routes are `GET /api/email/google/status`, `POST /api/email/google/connect`, `DELETE /api/email/google/connection`, `POST /api/email/automatic-send-consent`, and `PATCH /api/email/automatic-send-consent`. Google returns to the public one-use callback at `GET /api/email/google/callback`; it accepts only a stored, unexpired state created by an authenticated user.

The Gmail send scope is explicitly `https://www.googleapis.com/auth/gmail.send`; do not replace it with a broader Gmail scope. Review Google's [Gmail scope guidance](https://developers.google.com/workspace/gmail/api/auth/scopes), [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server), and [OAuth token security guidance](https://developers.google.com/identity/protocols/oauth2/resources/best-practices) before enabling a production client.

## Run the application

Start the API from `backend` with `npm run dev` and the React app from `frontend` with `npm run dev`. The frontend defaults to `http://localhost:5000`; override `VITE_API_URL` when the API is hosted elsewhere.

The access token lives in frontend memory and expires after 15 minutes. The seven-day refresh token is stored only as a hashed value in `user_sessions` and returned to the browser in an HttpOnly cookie. Refresh rotates the token; reuse of a rotated token revokes its session family. Email verification and password reset links expire after 30 minutes and can each be used once. Opening a verification link only checks it; the account is verified after the user presses the confirmation button, so email link scanners do not consume the token.

## Auth endpoints

- `POST /api/auth/signup`
- `POST /api/auth/signin`
- `GET /api/auth/verify-email?token=...` (checks the token without consuming it)
- `POST /api/auth/verify-email` with `{ "token": "..." }` (confirms the email)
- `POST /api/auth/resend-verification`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/auth/me` (Bearer access token required)

## Gmail OAuth and standing-consent endpoints

- `GET /api/email/google/status` (Bearer access token required)
- `POST /api/email/google/connect` (Bearer access token required; returns Google's authorization URL)
- `GET /api/email/google/callback` (public Google redirect; one-use state and PKCE verifier are required)
- `DELETE /api/email/google/connection` (Bearer access token required; revokes and clears local credentials)
- `POST /api/email/automatic-send-consent` with the current `{ "policyVersion": "..." }`
- `PATCH /api/email/automatic-send-consent` with `{ "action": "pause" | "resume" | "withdraw" }`
- `GET /api/applications` (Bearer access token required; returns the signed-in user's application and delivery state)
