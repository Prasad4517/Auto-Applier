# Authentication setup

The auth implementation uses the existing JavaScript API and Sequelize models. It does not apply migrations during application startup.

## Apply the migration manually

After the existing users migration has been applied, apply `src/migrations/20261220135926952-add-auth-verification-and-session-tables.js` using the project's normal Sequelize migration process. It adds `users.email_verified_at` and creates `auth_tokens` and `user_sessions`. Do not start signup or sign-in requests until the migration has been applied.

To check migration state without changing the database, run `npm run db:migrate:status`. A missing `email_verified_at`, `auth_tokens`, or `user_sessions` object is a schema setup problem; keep that as a server error and apply the pending migration rather than converting it to an invalid-credentials response. Unknown email addresses return the same generic 401 response as incorrect passwords.

## Configure email and secrets

Copy the new values from `.env.example` into your local `.env`. For local tests, `EMAIL_FROM="Auto-Applier <onboarding@resend.dev>"` works with a Resend API key, but Resend only delivers from that test sender to the email address on your Resend account. To send to other recipient addresses, verify a domain in Resend and use a sender on that domain. In production, also set `JWT_ACCESS_SECRET` to a randomly generated secret with at least 32 bytes. For example:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set `FRONTEND_URL` and `CORS_ORIGINS` to the deployed frontend URL. When the frontend and API are on different sites, use `COOKIE_SAME_SITE=none` and HTTPS so the refresh cookie can be sent securely. `COOKIE_SECURE=true` is also available for HTTPS development environments.

If the API runs behind a reverse proxy, set `TRUST_PROXY_HOPS` to the exact number of trusted proxies in front of Express (commonly `1`). Leave it at `0` when clients connect directly.

SQL query logging is off by default because query text can contain email addresses. Set `DB_LOGGING=true` only for short local debugging sessions; it is ignored in production.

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
