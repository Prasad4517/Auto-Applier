# Auto-Applier Job Discovery and Application Requirements

**Status:** Working requirements and phased implementation plan  
**Primary reference:** User-provided architecture notes and `mermaid-diagram.png`  
**Implementation rule:** The attached notes are a design input. They do not override explicit user instructions, repository security, provider terms, or the safety gates below. Proposed figures are not current configuration.

## 1. Product goal

Auto-Applier is a multi-user resume parsing, job discovery, matching, notification, and consent-bound application platform. Discovery is centralized so each source is scanned once per configured interval, jobs are stored once when storage is permitted, and each stored job is matched against candidates individually.

Example candidate criteria:

- Java Developer / Backend Developer
- About 24 months of experience
- Java, Spring Boot, REST APIs, microservices, Angular
- Candidate-preferred cities such as Pune, Bengaluru, and Hyderabad
- Graduation year 2024

Find relevant ordinary job postings and walk-in drives. Where a job explicitly asks candidates to apply by email, extract the recipient and the instruction with source evidence. Jobs that use a career portal remain useful discovery results and must be presented with their portal URL; they must not be converted into HR-email applications.

The target HR application flow requires the candidate to connect their own Gmail account with send-only permission and separately enable automatic applications before any personalized HR message is generated. Once both permissions are active, eligible messages are generated and sent automatically without a per-message approval prompt. The application's shared SMTP account remains for app-originated mail such as account verification and opt-in candidate notifications. Walk-in information is sent to candidates from the app mailbox when configured and opted in.

Coverage is best-effort across registered and permitted sources. The product must not claim it can search every website or find every post.

## 2. Architecture from the supplied diagram

```mermaid
flowchart TD
  S[Job Discovery Scheduler] --> E[Multi-Source Discovery Engine]
  E --> B[Brave Search API]
  E --> C[Company Career Pages]
  E --> A[ATS Job APIs]
  E --> P[Authorized Job Board Partners]
  E --> U[User Submitted Posts]
  E --> R[RSS and Public Feeds]
  B --> X[Job Extraction and Normalization]
  C --> X
  A --> X
  P --> X
  U --> X
  R --> X
  X --> H[HR Email and Application Method Extraction]
  X --> D[Job Detail Extraction]
  H --> V[Evidence Validation and Risk Review]
  D --> V
  V --> Q[Deduplication and Source Observations]
  Q --> J[(Central Jobs Database)]
  RU[Resume Upload] --> RP[Resume Parser]
  RP --> CP[Candidate Confirmed Profile]
  J --> M[Per-User Job Matching]
  CP --> M
  M --> GC[Candidate Gmail OAuth and Automatic-Send Consent]
  GC --> G[Personalized Application Generator]
  G --> O[Safety-Gated Durable Outbox and Gmail Send Worker]
  O --> AT[Application Tracking]
```

Each provider implements the same search/fetch/normalize contract and returns a normalized opportunity plus source identity, canonical URL, publication data, and evidence. Provider-specific access, quotas, and checkpoints remain separate from candidate matching and sending.

## 3. Source strategy and permissions

### Source types to support over time

1. Public ATS job-posting APIs, initially Greenhouse, Lever, and Ashby.
2. Company career pages and feeds where the source permits the requested collection and retention.
3. Authorized job-board/partner APIs such as Adzuna or Jooble when account and downstream use terms permit it.
4. RSS and other public feeds where permitted.
5. Brave as an optional discovery provider, subject to its API agreement and each destination publisher's rights.
6. User-submitted post text or links for manual review. Submitted URLs must not bypass source restrictions or the safe-fetch allowlist.
7. LinkedIn, Indeed, Glassdoor, and Naukri only through an authorized integration/partner path or other explicitly approved access. Do not automate logins, use session cookies, bypass access controls/CAPTCHA, or scrape against source rules.

Do not assume that a public endpoint grants unrestricted third-party aggregation, long-term storage, republication, LLM processing, or application submission. Record the permission basis before a source is enabled. A source being reachable, indexed, or allowed by `robots.txt` is not itself a reuse license.

### Source registry

Maintain an administrator-managed registry with at least:

- Source/provider type and stable source name.
- Employer/company and public board identifier when applicable.
- Source/career URL and country/region.
- Permission state (`pending_review`, `approved`, `blocked`, or equivalent) and a permission reference/notes.
- Enabled flag, polling interval, per-source request/result limits, and timestamps.
- Last scan outcome and source-specific checkpoint/cursor.

No source is live by default. Source administration is admin-only. For arbitrary public page fetches, use HTTPS-only, a host allowlist, robots/access checks, redirect validation, private-network/SSRF protection, size limits, and provider-specific rate limits.

## 4. Search and freshness requirements

- Search centrally, not once per candidate. Candidate profiles guide query generation, but source quotas and query rotation must be fair across roles/skills and avoid one profile consuming all query budget.
- Generate broad and narrow query groups for roles, skills, location, experience, passing year, email application intent, and walk-ins. Do not require every query term to appear; missing year or experience wording must not hide an otherwise relevant post.
- Do not send names, email addresses, resume text, or other unnecessary personal data to a search provider. Use only the minimum non-identifying query terms required.
- Use a configurable lookback policy, initially 48 hours as a candidate goal. A search API date filter is candidate discovery, not proof of the original publication time.
- Keep separate source publication time/date, first-seen time, last-seen time, and last-verified time. Track timestamp precision and date confidence. Do not label a date-only or missing date as exact 48-hour freshness.
- Re-seeing an old post, a page modification, or a repost must not reset the original post age. Preserve observations and flag uncertain reposts.
- Display `fresh`, `recent`, `old`, or `unknown` only when source evidence supports the classification. Keep older relevant jobs available in a separate view if desired.
- The initial 48-hour target is a product preference, not a guarantee. Explain coverage gaps, source failures, indexing delays, quotas, unavailable pages, and downtime in status/reporting.

Suggested initial freshness bands (configurable, not current values): `fresh <= 48h`, `recent <= 7d`, `old > 7d`, `unknown` where source publication time cannot be established.

## 5. Extraction, evidence, and risk review

Prefer structured ATS/API fields and JobPosting JSON-LD, then deterministic rules/regex/controlled dictionaries. AI may be an optional fallback for permitted page text, never a mandatory discovery dependency.

Normalize where evidence supports it:

- Role/title, employer, location, work mode, employment type, source job ID and application URL.
- Description, responsibilities, required/preferred skills, education, salary, application deadline.
- Experience range in whole months, with strictness preserved only when explicitly stated.
- Graduation/passout years, with strictness preserved only when explicitly stated.
- HR email and the exact nearby application instruction, or portal application method.
- Original post date and confidence/precision.

Do not invent missing company/title/eligibility/contact facts. For each extracted field, retain a source URL and a short supporting excerpt where permitted. Classify email application intent separately from general contact, support, or no-reply email addresses.

Email handling:

- Support ordinary email syntax. Obfuscated email parsing may be added as a conservative rule, preserving the original text and marking the normalized result for review.
- An MX lookup only shows domain mail routing; it does not establish that a mailbox exists or is genuine.
- Domain mismatch, free-mail domains, WhatsApp-only contact, unrealistic pay, and similar signals are risk indicators, not conclusive proof of fraud. Recruitment fees are a high-risk signal and must block sending pending review.
- Separate source-evidence status from scam/risk status. `verified_from_source` must not mean “employer verified” or “safe.”
- Only allow generation and sending after Gmail send permission and a separate automatic-application consent are active. Source evidence, risk, freshness, duplicate, match, resume ownership, and rate-cap checks must pass for each job.

## 6. Central storage, observations, and deduplication

Continue using existing users, profiles, resumes, jobs, walk-in drives, job matches, applications, notifications, and discovery-run tables. Do not create parallel job/user tables.

Add source registry and per-source checkpoint/scan outcome support. Add job observations where the source license permits storage. Observation data should include source identity, source URL/ID, observed time, source publication time/precision, content hash, and allowed evidence. Define retention per source and delete or avoid storing fields where the source terms require it.

Deduplicate using this order:

1. Employer requisition ID.
2. Provider-specific posting ID.
3. Canonical application/posting URL.
4. Company/title/location and description similarity.
5. HR email as supporting evidence, not as the sole identity.

Do not merge uncertain duplicates automatically. One candidate should not get multiple applications for the same opening, but the uniqueness model must account for genuine reposts/requisitions and later reapplication policy.

Pending duplicate pairs and admin-confirmed same-opening pairs block automatic applications for both job records. An admin-confirmed distinct pair remains independently eligible. Keep the records and source observations even when a pair is confirmed as the same opening; the review decision is not an automatic merge.

## 7. Resume matching

Use only the candidate's confirmed profile/resume facts. Reuse the existing parser and matching service, improving them as needed.

Suggested initial scoring (weights are tunable, not policy):

| Dimension | Initial weight |
| --- | ---: |
| Required skills | 35% |
| Experience | 25% |
| Role | 20% |
| Location | 10% |
| Education degree/specialization | 5% |
| Explicit passing year | 5% |

Suggested initial score bands: strong `>=85`, good `70–84`, partial `50–69`, low `<50`. Strict eligibility failures are separate from score. Missing data should be shown as unknown, not silently treated as a pass or fail. If a posting does not state a graduation-year rule, do not reject a candidate based on their year. If it explicitly requires a different year and is strict, show the mismatch.

## 8. Personalized email and candidate authorization

Generate personalized messages using deterministic templates, not a mandatory AI dependency. Use only confirmed candidate facts and relevant job details. No HR application message may be generated before Gmail authorization and the separate automatic-application consent are active. The candidate chooses the resume and grants the sending permission before automation begins. The system sends each eligible message without a per-message approval step.

Keep two distinct email systems:

- App SMTP: verification/reset messages and opt-in job/walk-in notifications from the application mailbox.
- Candidate mail: Gmail API OAuth (first provider) for HR applications from the candidate's connected account. Do not use the app mailbox to impersonate a candidate.

Gmail flow requirements:

- Request the least-privilege send scope (`gmail.send`) and use OAuth state/CSRF protections, secure callback handling, and provider-account identity checks. Do not request mailbox-reading permission for this send feature.
- Require a separate, explicit, versioned opt-in to automatic job applications after showing the user what will be generated, eligibility rules, daily/weekly caps, and pause/disconnect controls. Connecting Gmail alone is not consent to send.
- Keep provider tokens server-side, encrypted with a managed/rotatable key, never log them, and record provider, account identity, granted scopes, connection state, consent/policy version, and timestamps.
- No personalized mail generation or outbox insertion is allowed until both Gmail send authorization and automatic-send consent are active. Recheck both gates immediately before queueing and before sending.
- Provide disconnect/revocation and consent-withdrawal behavior; stop pending sends immediately when disconnected, revoked, or opted out. Clear consent on scope/account changes and require renewed consent after material policy changes.
- Persist each generated message and attachment selection as an immutable send snapshot for audit. It is a system record after the user's standing consent, not a per-message approval request.
- Use a durable outbox, per-user/provider quotas, retries with backoff for unambiguous failures, and an `unknown` state for ambiguous sends. A database idempotency key alone cannot guarantee exactly-once external delivery.
- Tell users that provider acceptance does not prove delivery/read. Do not request inbox-reading permission for the initial send-only feature.
- Automatic sending requires a separate opt-in and safeguards including conservative match/risk/freshness gates, caps, a pause control, an audit history, and immediate revocation. Avoid unsolicited bulk mail.

Phase 7 asks users to connect Gmail through the existing delegated, send-only OAuth flow. The Applications page shows each user's connection and automatic-send permission state and links directly to the Email access Settings panel. Connecting Gmail remains separate from the user's versioned opt-in to automatic applications. Outlook is outside this phase.

## 9. Scheduling and reliability

- Scan each enabled source centrally at its configured interval; do not rescan one source for every user.
- Use a durable DB-backed schedule/checkpoint or queue with a distributed lock, startup catch-up, per-source quotas, bounded concurrency, timeout, retry/backoff, and failure tracking.
- Do not advance a checkpoint on a failed/partial source run. Make provider ingestion idempotent and tolerate process restarts.
- Keep source scan outcomes separate enough to show which providers succeeded, failed, were throttled, or were skipped for permission reasons.
- Begin with database-backed scheduling if sufficient. BullMQ/Redis may be introduced later if scale justifies it.

## 10. Proposed API surface

Keep existing status/run, job/match, walk-in, application, notification, and profile APIs. Add only what each implementation phase needs.

Potential endpoints:

- `GET /api/discovery/sources`, admin-only source create/update, and run history/status.
- `POST /api/jobs/import` for authenticated user-submitted text; URL import must not bypass source rules.
- Job listing/filter endpoints for all jobs, fresh jobs, email-application jobs, and source/application URL details.
- `POST /api/email/connect/google`, OAuth callback, connection status/disconnect, and versioned automatic-send consent/pause endpoints.
- Application generation/queue/send/status endpoints, always enforcing ownership of application, resume, and email connection; generation and queueing must be rejected if Gmail permission or automatic-send consent is absent.

Do not expose an unrestricted send-mail endpoint. Admin-only source configuration must require permission evidence before enabling a source.

## 11. Frontend requirements

- Discovery dashboard showing discovered jobs, matching jobs, email-application jobs, walk-in drives, and source health with real data (never illustrative placeholder counts presented as live).
- Views for profile/resumes, matched jobs, email-application jobs, portal jobs, walk-in drives, drafts, application history, connected email, notifications, and admin source management.
- Show evidence/source link, date confidence/freshness, application method, risk/review state, and match explanation.
- Show Gmail connection, automatic-send consent, queued/sent/failed/unknown state, freshness/risk/duplicate status, and pause/disconnect controls distinctly. Do not show a per-message approval step in the opted-in automatic flow.

## 12. Phased implementation

### Phase 0 — Safe foundation

- Preserve discovery off by default until Brave storage/downstream processing rights and source reuse permissions are confirmed.
- Add requirement documentation, provider abstraction, source permission model, and synthetic fixtures.
- Keep development verification entirely offline with fixtures/mocks until live source permissions are registered.

### Phase 1 — Multi-source discovery

- Introduce a modular provider contract and admin-managed source registry/checkpoints.
- Implement published-job connectors for Greenhouse, Lever, and Ashby, subject to their current official docs and applicable terms.
- Add permitted company career page/RSS/manual-source adapters only with explicit source permission settings.
- Keep Brave optional and gated; no persistent result storage or downstream AI processing without written permission.
- Normalize both `email` and `website` application methods. Persist source IDs and canonical URLs.
- Use central scheduled scans, budgets, failure tracking, and idempotent updates.

### Phase 2 — Extraction, freshness, and risk

- Make structured/rule extraction work without OpenAI.
- Add field evidence, application-intent/email handling, posting-date precision, 48-hour freshness classification, scam risk flags, source observations, and conservative duplicate review.
- Preserve walk-in extraction and candidate notifications.

### Phase 3 — Matching

- Apply confirmed profile matching to centrally stored jobs.
- Include experience, skills, role, location, education, and explicit graduation-year rules.
- Show strict failures and missing profile evidence separately from match score.
- Return a per-dimension score/status and evidence-coverage percentage; calculate the score from confirmed, comparable dimensions only.
- Keep unknown candidate facts neutral: they do not count as a pass or fail and lower evidence coverage instead.

### Phase 4 — Gmail connection and automatic-application consent

- Implement send-only Gmail OAuth with secure state/CSRF handling and encrypted server-side token storage.
- Require a separate, explicit, versioned automatic-application opt-in with clear caps and pause/disconnect controls.
- Keep application generation and outbox insertion blocked until both permissions are active.

### Phase 5 — Personalized automatic applications

- Generate from confirmed profile facts and a user-selected resume, then send eligible messages from the connected Gmail account without per-message approval.
- Add a durable outbox, encrypted immutable message snapshots, ownership checks, safety gates, rolling caps, delivery state handling, and a pause/revoke mechanism.
- Keep portal jobs as portal links; never route them through email sending.
- Keep SMTP for app-originated messages only.

### Phase 6F — Search optimization and observability

- Track jobs discovered per provider, relevance, HR-email rate, duplicates, source coverage, and scan failures.
- Improve query templates from measured results and provide an admin discovery dashboard.

### Phase 7 — Gmail integration for users

- Ask users to connect Gmail with the existing delegated `gmail.send` OAuth flow.
- Reuse the current encrypted connection, versioned automatic-send consent, durable outbox, and pause/disconnect controls.
- Show per-user connection and consent state in the Applications area; link to the existing Email access Settings panel for connect, pause, resume, withdraw, and disconnect actions.
- Keep Gmail connection separate from consent to send applications. Outlook is not part of this phase.

### Phase 4 implementation — Gmail connection and standing consent

Phase 4 establishes identity and permission only. It does not generate messages or send applications; those belong to Phase 5.
Before starting, apply and smoke-check the pending Phase 1/2 discovery migrations. Keep all source entries disabled unless their reuse permission has been reviewed and recorded; source permission is independent of Gmail permission.

1. Store per-user Google identity and scope, AES-256-GCM encrypted access/refresh tokens, expiry, connection state, encryption key ID, and connection/revoke timestamps. The configured key map supports retaining old keys while rotating to a new active key.
2. Use Google's maintained Node OAuth library with authorization-code flow, S256 PKCE, hashed one-use state bound to the signed-in user, strict redirect validation, replay/expiry checks, and server-side ID-token verification. Request `gmail.send`, `openid`, and `email`; request no Gmail-reading scope.
3. Store versioned automatic-send consent separately from Gmail connection. Show policy version, eligible-job rules, selected-resume behavior, daily/weekly caps, and pause/disconnect controls. Connection alone never enables consent.
4. Provide status, connect, callback, disconnect, consent-enable, pause, resume, and withdraw endpoints. On Google account change, withdraw prior consent. Disconnect clears local tokens and attempts Google revocation.
5. Settings shows the connected Google identity and connection state, consent state, caps, and controls. Consent is standing authorization for the Phase 5 automation; there is no per-message candidate approval step.
6. Keep generation, outbox insertion, and message sending absent from Phase 4. Phase 5 must check both gates before generation/queueing and recheck before sending.
7. Verify OAuth denial, missing/expired/replayed state, PKCE exchange, wrong audience/unverified identity, missing send scope, missing refresh token, encryption/key rotation, account change, reconnect, disconnect/revocation, consent version mismatch, pause/resume/withdraw, and both independent authorization gates with mocked providers.

Google classifies `gmail.send` as a sensitive scope. For external projects in Testing mode, Google limits consent to added test users and their refresh tokens expire after seven days. Production use must meet Google's current OAuth verification requirements. Keep live provider authorization disabled by default and use mocked providers in automated tests. See [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) and [Google OAuth token security](https://developers.google.com/identity/protocols/oauth2/resources/best-practices).

## 13. Test and acceptance requirements

Use synthetic fixtures and mocked providers before any live discovery. Include tests for:

- Each ATS response schema, malformed responses, empty boards, timeouts, throttling, and partial failures.
- Source permission disabled/approved/blocked transitions and admin authorization.
- Freshness boundaries, date-only/unknown dates, old reposts, modified pages, and missed scheduler intervals.
- Email intent versus general/support email, obfuscated forms, fee requests, domain mismatch, and false-positive risk signals.
- Duplicate IDs/URLs, cross-source similar jobs, and uncertain duplicate review.
- A website application stays a website link and is never sent as an HR email.
- Strict versus flexible experience and passing-year criteria; unknown values remain unknown.
- Resume ownership, profile facts used in drafts, and candidate-specific attachment selection.
- OAuth denial/expiry/revocation, concurrent workers, send failures, ambiguous provider timeout, and restart after provider acceptance.
- SMTP/API acceptance wording does not claim confirmed inbox delivery.

Acceptance means: each connector is fixture-verified and permission-gated; records are normalized and uncertain duplicates are reviewed without automatic merging; source failures are visible; matching remains per candidate; no personalized message is generated or sent without Gmail send authorization and explicit automatic-send consent; and live-provider switches remain off until permissions and configuration are documented.

## 14. Current repository baseline

The repository already has Brave search, an in-process scheduler with a MariaDB lock, full-page extraction with OpenAI, source allowlisting/blocked hosts, evidence validation, global job and walk-in storage, per-profile matching, app-SMTP notifications, resume parsing, and `mailto:` application drafts.

At the time of this plan, discovery is disabled; Brave storage rights are not confirmed; the approved source-host list is empty; and the OpenAI key required by the current page extraction path is not configured. The current query uses monthly freshness and does not include graduation year. Current application mail is not sent through candidate OAuth.

These are implementation facts to re-check before each phase. Do not place credentials, OAuth tokens, resume content, or private candidate data in this document or in source control.

## 15. Implementation status (2026-12-22)

This section supersedes older baseline statements above when they describe the repository before implementation work began.

- **Phase 0:** Requirements and source permission gates are documented. Live discovery remains off unless explicitly configured.
- **Phase 1, first increment:** Implemented Greenhouse, Lever, and Ashby public-feed adapters; an admin-only source registry API and Settings UI; per-source checkpoints and observation records; centralized scheduled scans with a shared lock and retry backoff; and email-versus-career-portal normalization in the matched jobs view. Strict graduation-year evidence is stored and considered by matching without treating missing candidate education as a mismatch.
- **Fixture coverage:** Added mocked connector, extraction, normalization, permission-state, and matching scenarios. No provider was contacted during implementation.
- **Still pending in Phase 1:** Apply the new database migration, register sources only after their reuse rights have been reviewed, and verify scans against authorized development boards.
- **Phase 2 (2026-12-22):** Added timestamp/date-only freshness classification, separate risk status/flags, conservative duplicate candidate records with admin review endpoints/UI, and source evidence for extracted fields. New HR-message generation and manual `mailto:` sending are gated until Gmail OAuth and separate automatic-send-consent phases.
- **Phase 3 (2026-12-22):** Matching now uses confirmed skills, experience, current/preferred role, location, degree/specialization, and explicit passing year. Job and walk-in responses include dimension-level match details, evidence coverage, unknown-data notes, and strict eligibility failures separately from the score. Missing profile data is unknown, strict range/year mismatches are ineligible, non-strict mismatches remain partial, and stale stored job-match rows are removed when a rediscovered job no longer qualifies. Jobs and walk-in views show the breakdown and uncertainty.
- **Phase 3 fixture cases added:** Unknown skill/experience/role/location/education/year data, full dimension scoring, nested requirement facts, strict and non-strict passing years/experience, and degree versus institution field handling. The fee-risk regression now covers currency amounts and explicit no-fee negation.
- **Frontend Phase 0–3 alignment:** Jobs and walk-in pages expose API pagination, profile-match explanations, strict eligibility and unknown-data states, freshness/risk/duplicate indicators, and expandable extraction evidence. Filters are applied before pagination and the total reflects all matching results. Settings exposes notification preferences and admin discovery controls. Application status copy does not imply per-message candidate approval.
- **Phase 4 (2026-12-22):** Added send-only Gmail OAuth with PKCE, one-use hashed state, ID-token/account verification, AES-256-GCM encrypted token storage with key IDs, a distinct versioned consent record, pause/resume/withdraw/disconnect controls, selected-resume choice, and Settings UI. The Gmail migration is applied in development. OAuth remains disabled until OAuth test-client settings are supplied. Phase 4 itself contains no application-message generation or send endpoint.
- **Phase 4 fixture coverage:** OAuth URL/PKCE, verified account and audience, send-scope enforcement, hashed single-use state, denial/expiry/replay, encrypted token storage and key rotation, same-account refresh-token retention, missing refresh tokens, account changes, consent gating/version changes/pause/resume/withdraw, disabled OAuth, and local/remote disconnect cleanup.
- **Phase 5 (2026-12-22):** Added deterministic personalization from confirmed profile data, a user-selected completed/clean resume attachment, encrypted message snapshots, resume-content hashes, a MariaDB outbox, bounded background reconciliation and delivery workers, and per-user application status. Both send and queue checks enforce active/verified user status, Gmail `gmail.send` scope, current versioned consent, selected resume, strict matching, source-verified HR/application email, secure source URLs, timestamp-based 48-hour freshness, deadline, risk and duplicate holds, attachment size, and rolling daily/weekly caps. Website/portal jobs never enter the sender. Pausing, withdrawing, disconnecting, and changing Google accounts cancel queued messages; sends recheck authorization immediately before Gmail. Only explicit rate limits retry with bounded backoff; ambiguous results are marked `delivery_unknown` to avoid duplicate applications. The applications screen explains that Gmail API acceptance is not inbox delivery. `AUTO_APPLICATIONS_ENABLED` remains false by default.
- **Phase 5 fixture coverage:** Added tests for MIME personalization and attachment content, strict email-job gates, durable queue to Gmail acceptance, paused-consent cancellation, rate-limit retry, terminal provider rejection, ambiguous delivery, and Gmail send endpoint/scope behavior. Live Gmail sends are not used in tests.
- **Phase 6A (2026-12-22):** Added a shared Tavily/Brave search-provider interface and router, Tavily response/usage normalization, Brave transient preview handling, profile-cohort query generation, query priority and cooldown deduplication, monthly provider usage/reservation tracking, and Tavily-only normalized result metadata storage. Search queries exclude profile identity fields and resume text. New approved company sources receive query priority. Tavily's search path is integrated with the existing admin run and scheduler; Brave never enters the persistent job extraction path in this provider layer. Added `/api/discovery/provider-search/brave-preview` for an admin-only, transient Brave preview. Provider search remains off by default and Tavily's local credit budget defaults to zero.
- **Phase 6A tests:** Mocked tests cover Tavily search and usage responses, Brave transient handling, provider routing, query cohorts and dimensions, query deduplication/backoff, monthly budget exhaustion, usage-reported credits, provider failures, Tavily metadata persistence, and non-persistence of Brave results. Tests make no live API request.
- **Verification (2026-12-22):** Backend tests pass 76/76; backend syntax passes for 113 files; frontend ESLint and production build pass. The Phase 5 migration is applied and all outbox/resume ownership indexes and constraints are present in the development database. Google OAuth and automatic application sending are both disabled in the local environment; tests use mocked providers and no live message was sent.
- **Phase 6A operational status:** The additive provider-query migration is applied in the development database, and the status-service read check passed. No Tavily key was present in the checked local environment, and the feature flags and credit budget remain off; no live provider health check or search was made. The code and mocks do not establish that the Tavily account is available or that results meet coverage expectations.
- **Phase 6A configuration correction:** The local backend key is set under `TVLY_SEARCH_API_KEY`; the backend now accepts it as a compatibility alias for canonical `TAVILY_API_KEY`. Discovery switches and budgets remain unconfigured/off. No provider health check or live search was made.
- **Phase 6B (2026-12-22):** Added exact-host ATS board detection from persisted Tavily result metadata, deduplicated pending candidates in the existing source registry, source-result provenance, fixed-endpoint JSON probes for Greenhouse and Lever, an admin-only validation endpoint, approval gating on successful probes, and Settings review controls. Probes discard response bodies and persist only status, timestamp, and a safe error code. Search-result processing and candidate probing are bounded per run. No candidate is automatically approved or enabled.
- **Phase 6B permission boundary:** Ashby explicitly says it does not support tools aggregating postings from its Job Postings API. Ashby candidates are detected but not probed until an admin saves a source-specific integration/aggregation permission reference. Public endpoint availability is not treated as authorization. All ATS candidates still require the existing source permission review before scanning.
- **Phase 6B tests:** Added fixture coverage for ATS host and identifier validation, fixed probe origins, expected JSON shapes, Ashby permission gating, pending/disabled candidate creation, and approval rejection before a successful probe. No live provider or ATS API call is part of these tests.
- **Phase 6B operational status:** The additive migration is applied to the local development database. Discovery flags/budgets remain off, no search or endpoint probe was run live, and no real board was approved. Provider access and source reuse terms still require deliberate configuration and review.
- **Phase 6C (implementation):** Added bounded Tavily Extract batching, result classification and retry state, JobPosting JSON-LD parsing, evidence/provenance normalization, evidence-checked fallback extraction for email and portal applications, and reuse of existing risk, duplicate, matching, and canonical job services. Source pages require HTTPS, an approved host, public DNS resolution, and robots permission. Search-result retention and extraction request/credit budgets are separate from search budgets.
- **Phase 6D (implementation):** Added dedicated email-intent query templates, normal and obfuscated application-address recognition, application-email versus general-contact validation, authenticated/rate-limited `/api/jobs/import`, and a Jobs page import form for a reviewed source URL or pasted text. Pasted text is saved with `pending_review` and `USER_SUBMITTED_CONTENT`; it does not enter verified match results. URL imports use the existing host, robots, redirect, DNS-pinning, and size protections.
- **Phase 6E (implementation):** Added permission-gated RSS, Jooble, and Hacker News connectors with source configuration, per-source checkpoint/backoff, bounded requests/results, provenance, duplicate review, and retention. Adzuna is not enabled: its terms require a commercial licence for several uses relevant to this app, including login-gated listings, full descriptions, and commercial analysis. No general scraping connector was added.
- **Phase 6C–6E security and licensing:** RSS XML uses a patched parser version (`@xmldom/xmldom` 0.8.15), rejects DTD/entity declarations, and enforces a byte limit. Feed items do not trigger arbitrary page fetches. Source registration defaults to pending and disabled; operators must record reviewed permission before enabling a source. Tavily Extract is locally capped at five URLs per request although its API accepts larger batches.
- **Phase 6C–6E fixture coverage:** Added mocked tests for JSON-LD normalization, RSS and Atom parsing, DTD rejection, Jooble request/checkpoint limits, bounded Hacker News reads, Tavily Extract batches and partial failures, portal URL evidence, and unverified community-post provenance. Tests use no live provider requests.
- **Phase 6C–6E operational status:** Discovery and extraction remain off by default. Those migrations are additive and must be applied before startup. No live provider requests or source scans were made during those phases. The backend suite and syntax scan were executed on 2026-12-23 as part of Phase 6F.1 verification (results below).
- **Phase 7 (2026-12-23):** Added a per-user Gmail connection and automatic-send permission card to the Applications page. It directs users to a deep link for the existing Email access Settings panel, where the send-only OAuth connection and separate versioned consent can be managed. Connection states, consent states, and the deep-link route are feature constants. No backend OAuth, token, consent, or outbox behavior was duplicated or changed. Outlook is excluded.
- **Phase 7 verification status:** The backend Gmail and application safeguards remain covered by `mailbox.test.js` and `applications.test.js`. Frontend lint/build remain pending. The backend suite was executed on 2026-12-23; see Phase 6F.1 verification status below for its three failures outside the Phase 6F.1 files.
- **Discovery schema repair (2026-12-23):** Fixed the Phase 6C–6E MariaDB migration so changing `job_observations.source_id` nullability does not pass foreign-key references back into Sequelize's MySQL/MariaDB `changeColumn` generator. That generator emits an `ADD FOREIGN KEY` clause and omits the column alteration when references are supplied. Added a forward repair migration for databases where the original migration was already recorded, and a migration regression test for generated DDL and safe rollback.
- **Phase 6F.1 (2026-12-23):** Added persisted per-provider and per-source run metrics to the existing `discovery_runs` table: queries/API requests, raw returned results, unique jobs, new jobs, source-verified jobs, fresh jobs, email/portal jobs, walk-in drives, new duplicate review pairs, rejected results, provider failures, credits, and duration. Existing opportunity IDs deduplicate repeated observations within each run; raw result volume stays separate from newly inserted canonical jobs. Metrics use source publication evidence and configured freshness windows. Legacy runs keep new counters `NULL` because those values cannot be reconstructed safely; instrumented empty runs store zero. Brave transient previews remain non-persistent.
- **Phase 6F.1 verification status (2026-12-23):** The focused metrics, migration, provider-service, and query-engine tests pass. The backend syntax scan passes across 141 files. The additive migration is applied to the local development database and reports `up`; each other database still needs the migration before it can use the metrics. The full backend suite has three failures outside the Phase 6F.1 files: an ATS opportunity-summary assertion in `ats-discovery.test.js`, a resume month parser assertion in `resume.test.js`, and generated DDL nullability in `source-less-observation-migration.test.js`. No live provider requests or email sends were used.
- **Phase 6F.2–6F.3 (implementation):** Added persisted query-group quality counters, explicit-denominator rates, minimum-sample query ranking, bounded adjustments, cohort/query-kind balancing, retry/cooldown preservation, and exploration reservation. Legacy result rows without query-group provenance remain unattributed to a candidate cohort.
- **Phase 6F.4–6F.5 (implementation):** Added bounded source health and coverage summaries, UTC/date/provider/source/status filters, paginated run/query APIs, admin-only authorization, no-store responses, schema/index checks, provider readiness and local budget summaries, and missing-profile alerts. Dashboard data contains no credential values or raw query text.
- **Phase 6F.6 (implementation):** Added the responsive `/admin/discovery` dashboard with real persisted metrics, charts, quality rates, source health, coverage, provider budget, query groups, run history/detail, refresh handling, and loading/empty/error/unauthorized states. Existing jobs and applications pages were not replaced.
- **Phase 6F.7 verification status:** Focused backend tests passed 40/40 before the final review fixes; frontend utility tests passed 3/3. The review found and corrected source-scan match accounting, source request-failure counting, retry-state classification, exact permission counts, historical cohort attribution, optimizer fairness, deep pagination bounds, query/run pagination, and schema-check omissions. The changed tests, final frontend lint/build, full backend suite, and MariaDB migration status have not been rerun after these last edits because automatic execution review hit the current usage limit. The Phase 6F query-quality migration has not been applied to the local database in this turn, so the updated backend startup check will require that migration first. No provider calls, profile modifications, or email sends were made.
- **Target-profile readiness:** Discovery still requires an active verified user profile. The implementation reports a missing target profile but does not create or alter a profile. No profile was verified as ready during this implementation review.
- `npm audit --omit=dev` reports a high-severity advisory in the existing MariaDB connector; Sequelize v6's documented MariaDB driver range is 2.x, while npm's fixed versions require a 3.x connector, so schedule a separately tested Sequelize/driver compatibility upgrade before production rollout.
