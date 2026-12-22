# Opportunity discovery

The discovery worker searches for India job notices that explicitly ask a candidate to email a resume to a recruiter, and for walk-in/off-campus drives. It verifies extracted fields against page text, stores structured facts and source links, flags likely duplicate pairs for admin review, scores jobs against confirmed profiles, and creates in-app alerts. It currently blocks HR message generation and sending until Gmail send-only OAuth and separate automatic-application consent are implemented.

## Brave Search API data rights

Keep `DISCOVERY_ENABLED=false` and `BRAVE_STORAGE_RIGHTS_CONFIRMED=false` unless Brave has given you written rights for the planned persistence and processing. Brave's current terms prohibit retaining Search API data and creating derivative works without an applicable agreement. Included monthly credits do not grant storage rights. See [Brave API terms](https://api-dashboard.search.brave.com/terms-of-service) and [Brave API help](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).

Apply migrations in order before starting the API, including `20261222200000000-add-job-freshness-risk-and-duplicate-review.js`. Job freshness is computed from source publication evidence (`DISCOVERY_FRESH_HOURS`, default 48; `DISCOVERY_RECENT_DAYS`, default 7), never from when a job was last seen. Date-only evidence is marked less precise. Risk signals and similar-job candidates are separate from source verification; possible duplicates require admin review and are never automatically merged.

HR application generation and `mailto:` sending are currently blocked. A later Gmail phase must require both a send-only OAuth connection and a separate automatic-application opt-in before it can generate or queue any personalized message.

Before enabling persistent discovery, obtain a written agreement from Brave that covers storing search-derived records and processing the relevant data with the configured AI provider. Then confirm publisher/source rights separately. Only after those permissions are in place should the rights flag be changed. Do not place the API key in frontend environment files.

## Tavily and provider query engine

The provider query engine uses Tavily as the persistent search-metadata provider. It stores only normalized result metadata (URL, title, host, date, rank, and score); it does not retain Tavily snippets, raw page content, or generated answers. Tavily's [current output-retention guidance](https://help.tavily.com/articles/1612400809-storing-caching-retaining-output) permits storing its result metadata, while the underlying publisher's terms still govern extracting and retaining page content. Page extraction remains in the later ingestion phase and must stay restricted to reviewed `DISCOVERY_ALLOWED_SOURCE_HOSTS`. Search request and usage handling follows the [Tavily Search API](https://docs.tavily.com/documentation/api-reference/endpoint/search) and [Usage API](https://docs.tavily.com/documentation/api-reference/endpoint/usage).

The provider query engine builds shared, non-identifying cohorts from active, verified profiles. It uses job titles, preferred roles, skills, experience bands, locations, and explicitly available graduation years. It never uses candidate names, email addresses, phone numbers, resume text, or user IDs in search queries. Equivalent queries are hashed for deduplication; raw query text is not stored in history. Local monthly budgets use UTC calendar months; Tavily's reported usage follows the provider's billing cycle.

To enable the Tavily path for local development, set `TAVILY_API_KEY`, document the expected spend, and configure a positive monthly request budget and credit budget. `TAVILY_CREDIT_SAFETY_RESERVE` remains unavailable to the worker. Search depth is `basic` by default; the engine reads each response's reported credits instead of assuming each request has the same cost. The engine also reads Tavily's usage endpoint before a run and stops if either the local or provider-reported budget is exhausted. For example:

```dotenv
DISCOVERY_ENABLED=true
DISCOVERY_PROVIDER_SEARCH_ENABLED=true
TAVILY_API_KEY=...
TAVILY_MONTHLY_CREDIT_LIMIT=100
TAVILY_MONTHLY_REQUEST_LIMIT=100
TAVILY_CREDIT_SAFETY_RESERVE=10
TAVILY_SEARCH_DEPTH=basic
```

Leave `DISCOVERY_ENABLED=false`, `DISCOVERY_PROVIDER_SEARCH_ENABLED=false`, and the Tavily credit limit at `0` until the development account and budget are intentionally configured. Run the additive provider-query migration with `npm run db:migrate` before starting the backend. `GET /api/discovery/status` reports local provider configuration and tracked usage.

Brave is available only for an admin transient preview at `POST /api/discovery/provider-search/brave-preview`. The API response is returned directly to the admin and is not written to search-result rows, jobs, observations, or the extraction pipeline. This preview requires a positive `BRAVE_TRANSIENT_MONTHLY_REQUEST_LIMIT` and remains off by default. It does not fall back from a Tavily failure to a persistent Brave search.

The scheduler runs Tavily only when both discovery switches are enabled, the key is configured, and the local budgets allow requests. Mocked tests verify provider routing and persistence policy; they do not verify live account credentials or real result quality.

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
DISCOVERY_FRESH_HOURS=48
DISCOVERY_RECENT_DAYS=7
DISCOVERY_ADMIN_EMAIL=
DISCOVERY_EMAIL_NOTIFICATIONS_ENABLED=false
```

`BRAVE_SEARCH_API_KEY` is the canonical variable. For compatibility, `BRAVE_API_KEY` and `BRAVE_SEARCH_API` are also accepted; when more than one is set, the canonical variable takes precedence. Keep the key only in the backend environment.

The existing `OPENAI_API_KEY` and `OPENAI_MODEL` settings are reused for extraction. Page text is sent to the Responses API with `store: false`. API usage limits are enforced in MariaDB per run and per India calendar day. The admin email controls who can start a manual run; scheduled runs use the same configured budget.

Email alerts to candidates additionally require the administrator SMTP configuration and explicit notification preferences. Email addresses for HR are never used as a sender. Candidate application email delivery requires the later Gmail OAuth and explicit automatic-application consent phases; the current application does not generate HR email drafts or open a `mailto:` link.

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

## Permission-gated ATS sources

The backend also has a central registry for public Greenhouse, Lever, and Ashby job boards. Each board is registered once and scanned for all users. The scheduler stores the posting, records its source observation, and matches it against each confirmed candidate profile. It does not fetch arbitrary URLs from a job response.

Source management endpoints require the configured discovery administrator:

- `GET /api/discovery/sources` lists registered sources and checkpoints.
- `POST /api/discovery/sources` registers a board. New entries default to `pending_review` and disabled.
- `PUT /api/discovery/sources/:sourceId` updates review state, interval, and enabled status.

Example request body:

```json
{
  "source_type": "greenhouse",
  "company_name": "Example Company",
  "board_identifier": "example-company",
  "country": "India",
  "permission_status": "pending_review",
  "permission_reference": null,
  "enabled": false,
  "scan_interval_minutes": 180
}
```

Review provider and publisher terms for the specific source before setting `permission_status` to `approved`. Store a reference to that review in `permission_reference`; approval is an administrator attestation, not an automatic legal check. The API refuses to enable pending or blocked sources and refuses approval without a reference. Keep `DISCOVERY_ENABLED=false` until the development setup is ready. Pending and disabled boards are not scanned.

The public feeds use documented endpoints: [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html), [Lever Postings API](https://github.com/lever/postings-api/blob/master/README.md), and [Ashby Public Job Posting API](https://developers.ashbyhq.com/docs/public-job-posting-api). Provider responses are normalized into the existing `jobs` table; `job_observations` records first/last observation and publication precision. These public endpoints return board snapshots, so the checkpoint tracks the next due scan and last outcome rather than a pagination cursor. Listings with an explicit resume-to-email instruction can be drafted for email; other listings remain employer portal links. Portal jobs never produce an HR email draft.

`GET /api/jobs/matches?applicationMethod=all` returns email and website applications. Use `applicationMethod=email` or `applicationMethod=website` to filter. A source scan interval is configurable from 60 to 1440 minutes. `DISCOVERY_SOURCE_POLL_INTERVAL_MS` controls how often the scheduler checks which boards are due (default: 60000); source requests use timeouts, response size caps, a shared discovery lock, and retry backoff.

## Schema update

The source registry and observation tables are added by `20261222153000000-add-permission-gated-discovery-sources.js`. Apply it using the migration commands above before starting the updated backend. This workspace change has not applied the migration to a database.
