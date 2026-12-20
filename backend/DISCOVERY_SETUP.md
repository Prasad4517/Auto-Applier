# Opportunity discovery

The discovery worker searches for India job notices that explicitly ask a candidate to email a resume to a recruiter, and for walk-in/off-campus drives. It verifies extracted fields against page text, stores structured facts and source links, deduplicates records, scores them against confirmed profiles, and creates in-app alerts. The email application feature creates a candidate-reviewed draft; it does not send mail to HR.

## Brave Search API data rights

Keep `DISCOVERY_ENABLED=false` and `BRAVE_STORAGE_RIGHTS_CONFIRMED=false` unless Brave has given you written rights for the planned persistence and processing. Brave's current terms prohibit retaining Search API data and creating derivative works without an applicable agreement. Included monthly credits do not grant storage rights. See [Brave API terms](https://api-dashboard.search.brave.com/terms-of-service) and [Brave API help](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).

Before enabling persistent discovery, obtain a written agreement from Brave that covers storing search-derived records and processing the relevant data with the configured AI provider. Then confirm publisher/source rights separately. Only after those permissions are in place should the rights flag be changed. Do not place the API key in frontend environment files.

The worker stores structured opportunity fields, limited evidence quotes, source URLs and matching records, so it remains disabled until the storage agreement is in place. It fetches source pages only after checking robots.txt and rejects private-network targets. LinkedIn, Indeed and Naukri hosts are excluded from page fetching in the current configuration. LinkedIn prohibits unauthorized crawlers and scraping in its [prohibited software guidance](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions), and Indeed's [Terms of Service](https://in.indeed.com/legal) prohibit automated scraping/data mining without express written permission. Robots permission alone is not a publisher license; use only sources the operator is permitted to process.

## Search coverage and matching

Brave searches its indexed web, not every live page. Its Web Search endpoint returns at most 20 results per page, supports offsets 0 through 9, and may return fewer results or overlapping pages. This worker applies additional per-run query, request, and page-extraction budgets, then fetches only HTTPS source pages on `DISCOVERY_ALLOWED_SOURCE_HOSTS`. JavaScript-only pages, login-gated pages, blocked platforms, unapproved hosts, and pages that deny the worker in `robots.txt` cannot be extracted. No search API can guarantee that every posting is found.

Queries rotate through active verified profiles' current/preferred roles, resume skills, and broad experience bands, alongside India-wide queries for both email applications and walk-in drives. The matcher then evaluates each verified posting against each user's confirmed skills, experience, roles, location, and education. Non-strict experience limits do not hide an overqualified candidate; strict limits can mark a match ineligible. Matching remains an estimate, and employer criteria should be confirmed from the source.

## Configuration

Copy the variables from `backend/.env.example` into the private `backend/.env` file. Keep the default discovery settings until the rights above are confirmed:

```dotenv
BRAVE_SEARCH_API_KEY=
BRAVE_STORAGE_RIGHTS_CONFIRMED=false
DISCOVERY_ALLOWED_SOURCE_HOSTS=
DISCOVERY_ENABLED=false
DISCOVERY_ADMIN_EMAIL=
DISCOVERY_EMAIL_NOTIFICATIONS_ENABLED=false
```

`BRAVE_SEARCH_API_KEY` is the canonical variable. For compatibility, `BRAVE_API_KEY` and `BRAVE_SEARCH_API` are also accepted; when more than one is set, the canonical variable takes precedence. Keep the key only in the backend environment.

The existing `OPENAI_API_KEY` and `OPENAI_MODEL` settings are reused for extraction. Page text is sent to the Responses API with `store: false`. API usage limits are enforced in MariaDB per run and per India calendar day. The admin email controls who can start a manual run; scheduled runs use the same configured budget.

Email alerts to candidates additionally require the existing Resend configuration and explicit notification preferences. Email addresses for HR are never used as a sender. Candidate application email delivery requires a future Gmail/Outlook authorization flow; for now, the app opens a reviewed `mailto:` draft and the candidate attaches their resume and sends it.

## Database migration

After updating the backend files, apply pending migrations from `backend`:

```powershell
npm run db:migrate:status
npm run db:migrate
npm run db:migrate:status
```

The opportunity migration creates `walkin_drives`, discovery run/usage tables and adds evidence, status, dedupe and application-draft fields to existing tables. The API checks this schema during startup and reports the missing migration if it has not been applied.

## Main endpoints

- `GET /api/jobs/matches` — active verified email-to-HR job posts matched to the signed-in profile.
- `GET /api/walkin-drives/matches` — upcoming or date-unverified walk-in drives; past dates are hidden.
- `POST /api/applications/jobs/:jobId/draft` — create a human-reviewed application email draft.
- `GET /api/notifications` and `PUT /api/notification-preferences` — alerts and per-user settings.
- `GET /api/discovery/status` — provider configuration and latest run status.
- `POST /api/discovery/run` — administrator-only manual run.
