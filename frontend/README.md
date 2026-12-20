# Auto-Applier frontend

The React app contains the account flows for signup, email verification, sign-in, verification resend, and password recovery. Access tokens stay in memory; refresh tokens are kept in an HttpOnly cookie managed by the API.

Copy `.env.example` to `.env` if the API does not run at `http://localhost:5000`. Then install dependencies and start the dev server with `npm install` and `npm run dev`.

See [the backend auth setup](../backend/AUTH_SETUP.md) for the manual database migration and email provider settings.
