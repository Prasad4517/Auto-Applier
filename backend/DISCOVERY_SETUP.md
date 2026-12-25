# Opportunity discovery

The discovery worker searches authorized sources for email-application jobs, employer portal listings, and walk-in/off-campus drives. It verifies extracted fields against page text, stores structured facts and source links, flags likely duplicate pairs for admin review, scores jobs against confirmed profiles, and creates in-app alerts. Gmail application delivery uses a separate send-only connection and versioned user consent; discovery does not send messages.

## Discovery run metrics (Phase 6F.1)

Each provider search, Tavily extraction, Brave persistent run, and approved registered-source scan stores its counters on `discovery_runs`. `results_returned` counts raw results returned by search/feed sources, including repeated URLs; `unique_jobs_discovered` and `walkin_drives` count distinct persisted opportunity IDs observed in that run; `jobs_saved` and `drives_saved` count only newly inserted canonical records. `duplicate_candidates` counts newly created review pairs, not confirmed duplicates. `verified_jobs` means source evidence passed validation and does not claim employer legitimacy. `fresh_jobs` uses the configured publication timestamp precision and freshness windows; missing or uncertain dates do not count as fresh. Tavily credits are recorded on the provider run; Brave transient previews are never persisted as discovery runs.

Metrics added by the Phase 6F.1 migration are nullable on legacy rows because earlier runs did not record enough evidence to reconstruct them. A `NULL` historical metric means “not measured”; newly instrumented empty runs store zero. Apply pending migrations before starting the updated backend.

## Query quality, source health, and dashboard (Phase 6F.2–6F.6)

The Phase 6F quality migration adds per-run query-group metrics and a hashed association from persisted Tavily results to the query groups that returned them. It stores no raw search text, profile ID, user ID, or resume content. Legacy search results without that association are attributed to an unknown cohort; the dashboard does not infer a cohort from the latest query row.

Quality rates include their numerator and denominator. Rates with no denominator are returned as `insufficient_data`, and older run counters remain unknown when they were not recorded. Query priority changes require at least three attempts and 20 returned results, stay within the configured bounded adjustment, preserve a 20% exploration share when candidates are available, and balance selections by non-identifying cohort and query kind. These changes rank eligible queries only; they do not approve sources or change provider budgets.

The admin-only dashboard endpoints are `GET /api/discovery/dashboard`, `/runs`, `/runs/:runId`, `/metrics/providers`, `/metrics/queries`, `/metrics/coverage`, and `/metrics/health`. Date ranges use UTC and are limited to 90 days; pagination is bounded. The UI is at `/admin/discovery` and shows persisted metrics, permission and retry states, provider readiness, budgets, coverage, query groups, and recent run detail. Source health is capped at 500 displayed sources and reports when its state counts are partial. Coverage is based on configured sources and observed jobs; it does not represent all available jobs or the whole internet.

The dashboard reads profile readiness and reports a missing active verified target profile without creating or changing profile data. It does not run provider health checks, start discovery, send email, or change provider settings. Live provider and outbound email behavior remain behind the existing explicit configuration and permission gates.

## Brave Search API data rights

The global `DISCOVERY_ENABLED` switch is controlled in `src/constants/discovery-constants.js`. Keep `BRAVE_STORAGE_RIGHTS_CONFIRMED=false` unless Brave has given you written rights for the planned persistence and processing. Brave's current terms prohibit retaining Search API data and creating derivative works without an applicable agreement. Included monthly credits do not grant storage rights. See [Brave API terms](https://api-dashboard.search.brave.com/terms-of-service) and [Brave API help](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).

Apply migrations in order before starting the API, including `20261222200000000-add-job-freshness-risk-and-duplicate-review.js`. Job freshness is computed from source publication evidence (`DISCOVERY_FRESH_HOURS`, default 48; `DISCOVERY_RECENT_DAYS`, default 7), never from when a job was last seen. Date-only evidence is marked less precise. Risk signals and similar-job candidates are separate from source verification; possible duplicates require admin review and are never automatically merged.

HR application generation and `mailto:` sending are currently blocked. A later Gmail phase must require both a send-only OAuth connection and a separate automatic-application opt-in before it can generate or queue any personalized message.

Before enabling persistent discovery, obtain a written agreement from Brave that covers storing search-derived records and processing the relevant data with the configured AI provider. Then confirm publisher/source rights separately. Only after those permissions are in place should the rights flag be changed. Do not place the API key in frontend environment files.

## Tavily and provider query engine

The provider query engine uses Tavily as the persistent search-metadata provider. It stores only normalized result metadata (URL, title, host, date, rank, and score); it does not retain Tavily snippets, raw page content, or generated answers. Tavily's [current output-retention guidance](https://help.tavily.com/articles/1612400809-storing-caching-retaining-output) permits storing its result metadata, while the underlying publisher's terms still govern extracting and retaining page content. Page extraction remains in the later ingestion phase and must stay restricted to reviewed `DISCOVERY_ALLOWED_SOURCE_HOSTS`. Search request and usage handling follows the [Tavily Search API](https://docs.tavily.com/documentation/api-reference/endpoint/search) and [Usage API](https://docs.tavily.com/documentation/api-reference/endpoint/usage).

The provider query engine builds shared, non-identifying cohorts from active, verified profiles. It uses job titles, preferred roles, skills, experience bands, locations, and explicitly available graduation years. It never uses candidate names, email addresses, phone numbers, resume text, or user IDs in search queries. Equivalent queries are hashed for deduplication; raw query text is not stored in history. Local monthly budgets use UTC calendar months; Tavily's reported usage follows the provider's billing cycle.

To enable the Tavily path for local development, set `TAVILY_API_KEY`, document the expected spend, and configure a positive monthly request budget and credit budget. `TAVILY_CREDIT_SAFETY_RESERVE` remains unavailable to the worker. Search depth is `basic` by default; the engine reads each response's reported credits instead of assuming each request has the same cost. The engine also reads Tavily's usage endpoint before a run and stops if either the local or provider-reported budget is exhausted. For example:

```dotenv
DISCOVERY_PROVIDER_SEARCH_ENABLED=true
TAVILY_API_KEY=...
TAVILY_MONTHLY_CREDIT_LIMIT=100
TAVILY_MONTHLY_REQUEST_LIMIT=100
TAVILY_CREDIT_SAFETY_RESERVE=10
TAVILY_SEARCH_DEPTH=basic
```

Set `DISCOVERY_ENABLED` in `src/constants/discovery-constants.js` to `true` to allow discovery runs. Keep `DISCOVERY_PROVIDER_SEARCH_ENABLED=false` and the Tavily credit limit at `0` until the development account and budget are intentionally configured. Run the additive provider-query migration with `npm run db:migrate` before starting the backend. `GET /api/discovery/status` reports local provider configuration and tracked usage.

The source-less observation repair migration must also be applied with `npm run db:migrate` before startup. Older schemas made `job_observations.source_id` required, but Tavily and user-submitted observations have no registered source row. The migration keeps the existing source foreign key and changes only the column nullability; the API startup check reports any remaining mismatch instead of altering the schema automatically.

Brave is available only for an admin transient preview at `POST /api/discovery/provider-search/brave-preview`. The API response is returned directly to the admin and is not written to search-result rows, jobs, observations, or the extraction pipeline. This preview requires a positive `BRAVE_TRANSIENT_MONTHLY_REQUEST_LIMIT` and remains off by default. It does not fall back from a Tavily failure to a persistent Brave search.

The scheduler runs Tavily only when the global discovery constant and provider-search flag are enabled, the key is configured, and the local budgets allow requests. Mocked tests verify provider routing and persistence policy; they do not verify live account credentials or real result quality.

Brave persistence remains disabled until the storage agreement is in place. Approved registered sources and explicitly configured Tavily ingestion have their own provider, budget, host, and source-permission gates. The worker fetches source pages only after checking robots.txt and rejects private-network targets. LinkedIn, Indeed and Naukri hosts are excluded from page fetching in the current configuration. LinkedIn prohibits unauthorized crawlers and scraping in its [prohibited software guidance](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions), and Indeed's [Terms of Service](https://in.indeed.com/legal) prohibit automated scraping/data mining without express written permission. Robots permission alone is not a publisher license; use only sources the operator is permitted to process.

## Search coverage and matching

Brave searches its indexed web, not every live page. Its Web Search endpoint returns at most 20 results per page, supports offsets 0 through 9, and may return fewer results or overlapping pages. This worker applies additional per-run query, request, and page-extraction budgets, then fetches only HTTPS source pages on `DISCOVERY_ALLOWED_SOURCE_HOSTS`. JavaScript-only pages, login-gated pages, blocked platforms, unapproved hosts, and pages that deny the worker in `robots.txt` cannot be extracted. No search API can guarantee that every posting is found.

Queries rotate through active verified profiles' current/preferred roles, resume skills, and broad experience bands, alongside India-wide queries for both email applications and walk-in drives. The matcher then evaluates each verified posting against each user's confirmed skills, experience, roles, location, and education. Non-strict experience limits do not hide an overqualified candidate; strict limits can mark a match ineligible. Matching remains an estimate, and employer criteria should be confirmed from the source.

## Configuration

Copy provider and budget variables from `backend/.env.example` into the private `backend/.env` file. The global enable switch and sole discovery admin are code constants, not environment variables:

```dotenv
BRAVE_SEARCH_API_KEY=
BRAVE_STORAGE_RIGHTS_CONFIRMED=false
DISCOVERY_ALLOWED_SOURCE_HOSTS=
DISCOVERY_FRESH_HOURS=48
DISCOVERY_RECENT_DAYS=7
DISCOVERY_EMAIL_NOTIFICATIONS_ENABLED=false
```

Set `DISCOVERY_ENABLED`, the sole `DISCOVERY_ADMIN_EMAIL`, and `DISCOVERY_TARGET_PROFILE_EMAIL` in `src/constants/discovery-constants.js`. The configured admin is `prasadwaghmare38@gmail.com`; personalized search and match creation use the active, verified profile for `prasadwaghamare2002@gmail.com`. Discovered job records are shared in `jobs`, while candidate-specific recommendations are saved in `job_matches` for that profile. The backend rejects a manual run if the target account has no active, verified profile. Changes take effect after restarting the backend.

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

For Phase 6F, apply `20261223110000000-add-discovery-run-metrics.js` followed by `20261224110000000-add-discovery-query-quality-metrics.js`. Both migrations are additive and idempotent. The second migration is required for the dashboard and startup schema check; its status must report `up` before deploying the updated backend.

## Main endpoints

- `GET /api/jobs/matches` — active verified email and employer-portal jobs matched to the signed-in profile.
- `POST /api/jobs/import` — authenticated user submission from exactly one approved-source URL or pasted post text. Pasted text remains unverified and is not added to verified match results.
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

Review provider and publisher terms for the specific source before setting `permission_status` to `approved`. Store a reference to that review in `permission_reference`; approval is an administrator attestation, not an automatic legal check. The API refuses to enable pending or blocked sources and refuses approval without a reference. The global constant permits discovery execution but does not approve sources or override their permission gates. Pending and disabled boards are not scanned.

The public feeds use documented endpoints: [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html), [Lever Postings API](https://github.com/lever/postings-api/blob/master/README.md), and [Ashby Public Job Posting API](https://developers.ashbyhq.com/docs/public-job-posting-api). Provider responses are normalized into the existing `jobs` table; `job_observations` records first/last observation and publication precision. These public endpoints return board snapshots, so the checkpoint tracks the next due scan and last outcome rather than a pagination cursor. Listings with an explicit resume-to-email instruction can be drafted for email; other listings remain employer portal links. Portal jobs never produce an HR email draft.

`GET /api/jobs/matches?applicationMethod=all` returns email and website applications. Use `applicationMethod=email` or `applicationMethod=website` to filter. A source scan interval is configurable from 60 to 1440 minutes. The scheduler checks which boards are due once per `DISCOVERY_SOURCE_POLL_INTERVAL_MS` setting in `src/constants/discovery-constants.js`; source requests use timeouts, response size caps, a shared discovery lock, and retry backoff.

Discovery cadence values live in `src/constants/discovery-constants.js` and require a backend restart after changes. For local testing, `DISCOVERY_MANUAL_RUN_COOLDOWN_MS` is `0`, so the admin can start a new run as soon as the active run finishes. Set it to a positive duration to enable throttling; `DISCOVERY_MANUAL_RUN_RATE_LIMIT` controls accepted runs per window. Each **Run discovery now** click queues one run; it does not repeat itself. `DISCOVERY_AUTO_RUN_INTERVAL_MS` defaults to 3 hours for the scheduled Brave path, and `DISCOVERY_PROVIDER_SEARCH_INTERVAL_MS` defaults to 3 hours for Tavily search and ingestion. `DISCOVERY_SOURCE_POLL_INTERVAL_MS` defaults to 1 minute and only checks per-source checkpoints; each source's configured scan interval determines when that source is actually fetched. The scheduler starts its first pass after `DISCOVERY_SCHEDULER_INITIAL_DELAY_MS` (30 seconds by default).

## Schema update

The source registry and observation tables are added by `20261222153000000-add-permission-gated-discovery-sources.js`. Apply it using the migration commands above before starting the updated backend.

## Phase 6B: discovered ATS board review

The provider-search worker classifies exact Greenhouse, Lever (global and EU), and Ashby hosted-board URLs from persisted Tavily metadata. It creates a deduplicated `discovery_sources` candidate with `permission_status=pending_review` and `enabled=false`, retains a reference to the Tavily result, and never imports jobs during candidate discovery. EU Lever candidates keep their region so board validation and later scans use Lever's EU API host.

Greenhouse and Lever candidates receive a bounded dry-run request to their fixed public JSON endpoint. The response is shape-checked and discarded; only a validation state, timestamp, and safe error code are kept. Requests use provider-specific fixed hosts, validated board identifiers, a timeout, and a response-size cap. Invalid and failed candidates remain disabled and cannot be approved through the admin API.

Ashby states that it does not support tools that aggregate postings from its Job Postings API. The discovery worker therefore does not probe an Ashby candidate until an administrator has saved a source-specific permission reference. That reference must document explicit integration/aggregation authorization or a supported partner feed; a public board URL by itself is not authorization. The existing Ashby scanner remains gated by the same approved permission reference and is not enabled by candidate discovery.

In Settings, an administrator can review a discovered URL, run or retry a dry-run probe, save the source-specific permission reference, approve or block the source, and enable scanning only after approval. Approval of a discovered candidate requires a successful board probe. Manual source registration remains available and still starts disabled. No existing source is automatically approved.

The admin-only source endpoints are `GET /api/discovery/sources`, `POST /api/discovery/sources`, `PUT /api/discovery/sources/:sourceId`, and `POST /api/discovery/sources/:sourceId/validate`. Validation returns the source with `board_validation_status`, `board_validated_at`, and `board_validation_code`; it never returns or stores the probe response.

Apply `20261222240000000-add-discovered-ats-board-candidates.js` after the provider-query and source-registry migrations. The migration adds candidate provenance, probe state, and a processing checkpoint to existing discovery tables. Keep Tavily discovery flags and budgets disabled until provider credentials, budget, and source reuse permissions are intentionally configured. The backend accepts `TAVILY_API_KEY` as the canonical key and `TVLY_SEARCH_API_KEY` as a compatibility alias; the canonical variable takes precedence.

## Phases 6C, 6D, and 6E: ingestion, imports, and authorized feeds

Apply `20261222250000000-add-phase-6cde-ingestion-and-feeds.js` after the provider-query and ATS-candidate migrations. It adds bounded result-ingestion state, canonical job links, feed-source configuration and limits, and source-less observations for Tavily results and user submissions.

Tavily Extract is disabled by default. When intentionally enabled, it processes at most five URLs per request and uses separate monthly request and credit budgets. Basic extraction costs one credit per five successful URL extractions; advanced costs two credits per five. The worker matches returned content to requested URLs because response order is not guaranteed, and it tracks per-URL failures. Structured `schema.org/JobPosting` JSON-LD is preferred; fallback extraction accepts an email application only when the page ties the address to applying, or a portal application only with an evidence-backed HTTPS application URL.

All source-page fetches go through the existing HTTPS allowlist, public-DNS pinning, robots check, redirect validation, content cap, and restricted-host block. This also applies to user-submitted URLs. Pasted job text is not fetched; it is stored as a user submission with review-required status and cannot be treated as a source-verified match.

Users can submit a URL or pasted post from the Jobs page. The endpoint is `POST /api/jobs/import`, requires authentication, accepts exactly one of `url` or `text`, and is limited to five requests per authenticated user per 15 minutes in the current API process. A URL must be on a reviewed `DISCOVERY_ALLOWED_SOURCE_HOSTS` host. Pasted text is extracted with evidence checks, risk-scored, and marked pending review; it does not enter verified match results. Repeated submissions use stable observation keys and enter the existing duplicate-review flow.

RSS, Jooble, and Hacker News sources can be registered from Settings. Each source starts pending and disabled, must have a documented permission reference before approval, and has independent scan scheduling, request/result caps, failure backoff, observation provenance, and retention. RSS XML is capped at 2 MiB and rejects DTD/entity declarations; only configured feeds are fetched. Hacker News reads a fixed API host and respects its request bound. Jooble keys are country-specific environment variables and the connector enforces its documented daily request allowance per country source.

Adzuna is not connected. Its terms require a commercial licence for several uses relevant to this application, including login-gated listings, full job descriptions, and commercial analysis. Re-evaluate it only after the appropriate written licence is in place. Do not use an unreviewed source or arbitrary web scraper as a substitute.

Example environment settings (all keep ingestion disabled by default):

```dotenv
DISCOVERY_PROVIDER_SEARCH_ENABLED=false
TAVILY_EXTRACT_ENABLED=false
TAVILY_EXTRACT_MONTHLY_REQUEST_LIMIT=0
TAVILY_EXTRACT_MONTHLY_CREDIT_LIMIT=0
TAVILY_EXTRACT_DEPTH=basic
DISCOVERY_ALLOWED_SOURCE_HOSTS=
JOOBLE_API_KEY_IN=
```

The main external references are [Tavily Extract](https://docs.tavily.com/documentation/api-reference/endpoint/extract), [Schema.org JobPosting](https://schema.org/JobPosting), [Jooble REST API](https://help.jooble.org/en/support/solutions/articles/60001448238-rest-api-documentation), [Hacker News API](https://github.com/HackerNews/API), [RSS 2.0](https://www.rssboard.org/rss-specification), and OWASP's [Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
