Auto-Applier: Complete job discovery implementation strategy
My recommendation is to build a continuous, multi-provider job discovery engine that uses both Brave Search API and Tavily Search API, while preserving your existing architecture, database, extraction pipeline, matching engine, scheduler, and application workflow.

The most important design decision is this:

Search for jobs centrally, store normalized job records once, and match those jobs against every user's experience and resume.

Do not run a separate web search for every user. That would exhaust your free API quotas very quickly.

Instead, the system should continuously discover jobs across permitted sources, enrich and validate them, store them, and then determine which candidates qualify.

There is also an important distinction:
- Discovering a job is not the same as having permission to store its content.
- Finding an email address is not the same as verifying that it belongs to a genuine recruiter.
- Finding a job is not the same as confirming that a candidate is eligible.
- A search API finding a LinkedIn URL does not authorize scraping LinkedIn.
We should maximize useful coverage without building a fragile crawler or violating source restrictions.
1. Target architecture
Keep your existing architecture. Extend the discovery engine with provider routing, query generation, result enrichment, and source-specific ingestion.
Auto-Applier — target discovery architecture
Central Job Discovery Scheduler
Runs periodically and manages source-specific scanning
Discovery Query Generator

Role · Skills · Experience · Location · Graduation year · Application method · Freshness
Brave Search
Discovery provider
Supplementary search, source discovery and transient results according to its license.

Tavily Search
Primary search provider
Permitted search, extraction and enrichment workflows.


Existing ATS connectors
Greenhouse · Lever · Ashby · future authorized partners

Result Aggregation and Source Classification
Normalize URLs · identify source · remove duplicates · preserve provenance
Enrichment and Extraction
Structured extraction
ATS JSON · JobPosting JSON-LD · approved APIs
Search-result extraction
Permitted snippets · supported extraction APIs
HR email extraction
Recipient · application instruction · evidence
Job classification
Experience · location · skills · eligibility


Existing Validation, Risk and Deduplication
Freshness · source evidence · risk · duplicate review · permission checks
Existing Central Jobs Database
One canonical job with multiple source observations where retention is permitted
Existing Per-User Matching Engine
Experience · Skills · Role · Location · Education · Passing year
Email application jobs
Eligible for consent-bound Gmail workflow
Portal application jobs
Show application URL to candidate


The architecture above adds capabilities around your existing system. It does not require replacing your existing implementation.
2. How to use both APIs — exact responsibility
This is the most important part of the implementation.

Your .env already contains both API keys. Keep both configured, but do not treat them as interchangeable storage providers.
Tavily Search API
Primary ingestion provider

1,000 free credits/month
Recommended responsibilities:
- Search for job openings using targeted queries.
- Discover company career pages and ATS board URLs.
- Find public hiring posts containing email application instructions.
- Enrich permitted results using Tavily Extract.
- Store permitted search metadata, extracted facts and observations.
Tavily's current documentation explicitly permits storing API output, including metadata, snippets, extracted content and derived information. However, it does not grant rights to third-party website content. Publisher restrictions still apply. 
Tavily Help Center+1

Brave Search API
Secondary discovery provider

~1,000 free Search requests/month
Recommended responsibilities:
- Discover additional public job sources.
- Run supplementary searches when Tavily coverage is weak.
- Compare search coverage and relevance.
- Display transient search results for source discovery.
Important: Standard Brave Search terms prohibit persistent storage of search results and derivative works, except transient operational storage. Its current documentation says storage rights require a custom agreement. Do not send Brave results into your persistent job-extraction and storage pipeline without that agreement. 
Brave Search API+1


Provider routing rules
Situation	Provider
Discover new Java/Spring Boot jobs	Tavily
Discover company career pages	Tavily
Find email-to-HR hiring posts	Tavily
Extract content from permitted URLs	Tavily Extract
Find more sources when coverage is weak	Brave, transiently
Compare search quality	Both, separately
Persist Brave search results	Not without custom rights
Persist permitted Tavily-derived job records	Yes, subject to publisher rights
Do not automatically send every Tavily result to Brave. That wastes your monthly allowance.

Also, don't assume Tavily's 1,000 credits equal 1,000 searches. Search depth and extraction operations have different credit costs. Use actual provider-reported usage to maintain your budget. 
tavily.com+1

3. Query generation — the feature that determines job coverage
Your existing query generator should be extended rather than replaced.

It should create queries across several independent dimensions.
A. Role-based queries
For example:
"Java Developer" jobs India
"Spring Boot Developer" hiring Pune
"Backend Developer Java" Bengaluru
"Java Full Stack Developer" Hyderabad
"Software Engineer 1" Java India
"Associate Software Engineer" Spring Boot
"Junior Java Developer" 0-2 years


B. HR email application queries
This is particularly important to your product.

Create a dedicated query group for jobs where the employer explicitly asks candidates to email their resumes.
"Java Developer" "send your resume" India
"Java Developer" "share your CV" hiring
"Spring Boot Developer" "email your resume"
"resume to" "Java Developer" Pune
"send CV to" software developer India
"mail your updated resume" Java
"walk-in" "send your resume" Java Pune
"HR email" Java developer hiring


Also support variations:
- Send your CV to
- Forward your resume to
- Interested candidates can mail
- Share your profile at
- Drop your resume at
- Apply by sending your resume
- Contact HR at
- Email your updated CV
Do not rely only on @gmail.com or @company.com in search queries. Some search engines omit email addresses from indexed snippets.
C. Experience-based queries
Generate queries for multiple experience bands:
Band	Search terms
Fresher	0 years, freshers, graduate
Entry-level	0–1 years, 0–2 years
Junior	1–2 years, 1–3 years
Intermediate	2–3 years, 2–4 years
Do not force an exact experience requirement into every query. Many job descriptions do not mention experience in their title.
D. Graduation-year queries
Support explicit batch requirements:
"2024 batch" Java developer hiring
"2025 passout" software developer
"2026 batch" walk-in Java
"2024 2025 graduates" Spring Boot


Passing year should be a search signal, not a universal eligibility filter.
E. Location queries
For India, maintain configurable location coverage:
- Pune
- Mumbai
- Bengaluru
- Hyderabad
- Chennai
- Noida
- Gurugram
- Delhi
- Ahmedabad
- Kochi
- Remote India
Include remote and hybrid jobs separately.
F. Source-specific queries
Use query operators to discover different types of public pages:
site:linkedin.com/posts "Java Developer" hiring
site:linkedin.com/jobs "Spring Boot Developer"
site:indeed.com "Java Developer" India
site:glassdoor.co.in "Java Developer" jobs
site:naukri.com "Spring Boot Developer"
site:jobs.lever.co "Java Developer"
site:boards.greenhouse.io "Java Developer"
site:jobs.ashbyhq.com "Backend Engineer"


These queries can help discover indexed URLs. They do not provide authorized access to the underlying platforms or permission to retain their content.

For LinkedIn, Indeed, Glassdoor and Naukri, keep the distinction between search discovery, user-submitted content and authorized ingestion. Do not bypass their restrictions.
4. Build a query engine instead of maintaining hundreds of hardcoded queries
I recommend these modules:
Module	Responsibility
QueryTemplateRegistry	Maintain reusable query templates
CandidateCohortBuilder	Group similar candidate requirements
JobQueryGenerator	Generate search queries
QueryPriorityEngine	Prioritize valuable queries
ProviderRouter	Select Tavily or Brave
QueryDeduplicator	Prevent repeated queries
QueryBudgetManager	Enforce monthly credits
SearchExecutionService	Execute provider requests
SearchResultNormalizer	Convert results into a common structure
An example query object:
{
  "role": "Java Developer",
  "skills": ["Java", "Spring Boot", "REST API"],
  "experience": {
    "min": 0,
    "max": 2
  },
  "locations": ["Pune", "Bengaluru"],
  "graduationYears": [2024, 2025],
  "applicationMethods": ["EMAIL", "PORTAL"],
  "intent": "HR_EMAIL_APPLICATION",
  "freshness": "LAST_48_HOURS",
  "provider": "TAVILY"
}


This is a query specification, not a requirement that every search contain all those terms.
Critical improvement: candidate cohorts
Suppose your application has 1,000 users.

Do not execute 1,000 individual searches.

Instead, group users into compatible cohorts:
- Java, 0–2 years, Pune/Bengaluru.
- Java Full Stack, 1–3 years, India.
- Python Backend, 0–2 years, remote.
- Angular Developer, 1–3 years, Pune.
Search once for each relevant cohort and reuse the resulting canonical jobs for matching.

Use individual candidate preferences during the matching stage, not as a reason to repeat identical searches.
5. Search strategy: three discovery layers
I would implement three complementary discovery mechanisms.
Layer 1 — Direct ATS job discovery
Highest priority
greenhouse.com


Your existing adapters already support Greenhouse, Lever and Ashby.

Extend them by building a company board registry that discovers and registers company board identifiers after permission review.

Example:
- Company careers URL
- Identify ATS provider
- Extract board identifier
- Validate board
- Register approved board
- Scan published jobs
- Save new and updated postings
These feeds provide structured job data and should be your most reliable ingestion path.

Layer 2 — Search-engine discovery
High priority
linkedin.com


Tavily discovers jobs and career pages beyond your registered ATS boards.

It should also identify:
- Company career pages.
- Public job announcements.
- Hiring posts with email instructions.
- Walk-in drives.
- Newly discovered ATS boards.
Use Brave for supplementary transient discovery.

Layer 3 — Additional authorized sources
Expansion
hongkiat.com


Add:
- Authorized Adzuna and Jooble APIs.
- RSS job feeds.
- Hacker News hiring threads.
- Public company hiring newsletters.
- Authorized Telegram or community feeds.
- User-submitted LinkedIn posts and job descriptions.
Each connector must have its own source identity, permission record, checkpoint and normalization adapter.

For the ATS layer, use the official documentation as the implementation reference:
- Greenhouse Job Board API
- Lever Postings API
- Ashby Public Job Posting API
Public availability does not automatically grant unrestricted commercial aggregation rights. Review each applicable source's terms before enabling persistent ingestion.
6. Result enrichment and job extraction
Search engines will not always return complete job descriptions. This is where your existing extraction architecture becomes important.

For each search result, follow this process:
1. Identify the result type
   
   Classify it as:
   - Individual job posting.
   - Company career page.
   - ATS board.
   - LinkedIn hiring post.
   - Walk-in announcement.
   - General hiring announcement.
   - Irrelevant result.
2. Check source and access permission
   
   Identify the original publisher, canonical URL, source access method and permission status.
   
   Reject blocked or unauthorized fetching. Do not treat an API's ability to retrieve a page as permission to reuse it.
3. Extract job details
   
   Use the following priority:
   1. Official structured API response.
   2. JobPosting JSON-LD.
   3. Permitted page content.
   4. Tavily Extract for permitted URLs.
   5. Deterministic extraction from permitted snippets.
   6. Optional AI extraction fallback.
4. Extract application information
   
   Determine whether the job requires:
   - Emailing an HR/recruiter.
   - Applying through a career portal.
   - A third-party application form.
   - A walk-in interview.
   - Another explicitly documented method.
5. Run your existing validation pipeline
   
   Validate required fields, source evidence, date confidence, eligibility, risk indicators and duplicate candidates.
6. Store only permitted records
   
   Store the canonical job, source references, evidence and observation history according to the relevant provider and publisher permissions.
Important: separate search result from canonical job
One job can be found through multiple searches.

For example:
- Tavily finds a Java Developer opening.
- An ATS adapter finds the same opening.
- A company career page links to the same requisition.
You must create one canonical job record and retain the permitted source observations.

Do not create three jobs.
Job record fields to preserve
Your existing schema should be reused and extended only where necessary.
Field	Purpose
title	Job designation
company	Employer
description	Permitted job description
skills	Required and preferred skills
min_experience	Minimum experience
max_experience	Maximum experience
location	Job location
work_mode	Remote / Hybrid / Office
graduation_years	Explicit batch requirements
salary	Published compensation
application_method	EMAIL / PORTAL / OTHER
hr_email	Explicitly supported recipient
email_application_evidence	Instruction supporting email application
application_url	Actual application destination
source_type	ATS / Career / Search / Feed / User
source_url	Original posting
published_at	Original publication time
first_seen_at	First observation
last_seen_at	Most recent observation
freshness_status	Fresh / Recent / Old / Unknown
risk_status	Risk assessment
extraction_confidence	Extraction quality
Do not overwrite the original publication date when a job is rediscovered.
7. HR email discovery deserves its own pipeline
This is one of your application's differentiating features.

I would not mix all email addresses found on a page into the hr_email field.

Create an explicit classification process.
HR email extraction pipeline
Search result or permitted hiring post
Email address and application instruction extraction
Determine whether email is explicitly an application recipient
Application email
Evidence found
Candidate can be considered for the email application flow after all other checks.
General contact
Review
Do not automatically send an application.


For every email application, preserve:
{
  "hr_email": "recruitment@example.com",
  "application_method": "EMAIL",
  "email_application_evidence": {
    "instruction": "Send your updated resume to recruitment@example.com",
    "source_url": "https://example.com/careers",
    "evidence_type": "PERMITTED_SOURCE_TEXT",
    "confidence": "HIGH"
  },
  "risk_status": "PENDING_REVIEW"
}


This is illustrative data, not an actual job.

Your existing Phase 5 sending gates should remain unchanged. Only source-supported, eligible, safe jobs can enter the automatic application workflow.
8. How frequently should the search run?
I recommend a combination of frequent incremental scans and less frequent broad discovery.
Job discovery operation	Suggested schedule
Registered ATS board scans	Every 1–3 hours
Targeted Tavily searches	Every 3–6 hours
HR email hiring searches	Every 4–6 hours
Company career-page discovery	Daily
New ATS board discovery	Daily
Broad role and location searches	Daily
Older-job revalidation	Every 24–48 hours
Source health checks	Every 15–30 minutes
These are initial configuration recommendations, not fixed API guarantees.

The scheduler must also support:
- Distributed locking.
- Per-provider request limits.
- Per-source checkpoints.
- Retry with exponential backoff.
- Query rotation.
- Partial scan recovery.
- Monthly budget limits.
- No duplicate concurrent searches.
Your existing scheduler and MariaDB locking implementation should be reused.
9. Free API credit optimization
This is especially important because both providers have limited free allowances.
Monthly provider budget
1,000
Tavily credits
Monthly starting allowance
1,000
Brave searches
Approximate equivalent of $5 in free Search credits

Brave's current Search pricing is $5 per 1,000 requests with $5 monthly credits. Tavily advertises 1,000 free credits per month. 
Brave Search API+1


My suggested initial Tavily allocation:
Search operation	Budget
New job discovery	350
HR email discovery	250
Company/ATS discovery	150
Search result enrichment	150
Emergency reserve	100
Total	1,000
These are internal budget points, not guaranteed request counts.

Implement a ProviderUsage tracker:
provider
operation
query_hash
credits_consumed
request_count
response_status
execution_date
monthly_period


Rules:
1. Never exceed the configured monthly budget.
2. Prioritize new and high-value queries.
3. Do not repeat queries that have recently returned the same results.
4. Cache query execution metadata and permitted outputs.
5. Use ATS feeds for routine updates instead of repeatedly searching the web.
6. Use Brave only for targeted supplementary discovery.
7. Never create multiple free accounts to bypass provider quotas.
I would also implement a provider circuit breaker. If Tavily exhausts its budget, the system should pause Tavily ingestion rather than silently route all queries through Brave and start storing results that cannot legally be retained.
10. What should happen when a user registers?
This is where the central discovery architecture provides value.

Suppose three users register:
User	Experience	Skills	Location
A	Fresher	Java, Spring Boot	Pune
B	1–2 years	Java, Spring Boot, Angular	Pune
C	2–3 years	Python, Django	Bengaluru
The system creates two search cohorts for the first two users and one for the third, subject to the query strategy.

A Java Developer opening is found.

The system stores it once, then evaluates it against all three profiles.
One discovered job
Java Backend Developer
Pune · 0–2 years · Java · Spring Boot
User A
Potential match

Evaluate required skills, education and experience.
User B
Potential match

Evaluate Angular requirement and experience range.
User C
Not a role match

Python/Django profile does not meet the role requirements.

The actual match scores must come from your existing matching engine, not the illustrative labels above.

Important: Your search engine must not exclude jobs merely because a job description does not mention graduation year or exact experience. Leave missing requirements unknown and let your matching engine evaluate the evidence.
11. Implementation phases from here
Based on your supplied implementation report, Phases 0–5 have been developed. I would now organize the remaining discovery work into the following phases.

Keep Phase 7 focused on asking users to connect Gmail. The current discovery work closes the larger job-ingestion gap first.
Remaining implementation roadmap
1. Phase 6A — Provider integration and intelligent query engine
   Start here
   - Integrate existing Tavily and Brave adapters into one provider router.
   - Build query templates for roles, skills, experience, location, graduation year and HR email.
   - Implement cohort-based query generation.
   - Add monthly credit tracking and query deduplication.
   - Enforce separate storage permissions for each provider.
   Deliverable: A working search engine that generates, prioritizes and executes queries.
2. Phase 6B — Expand company and ATS discovery
   - Build a company careers discovery registry.
   - Discover Greenhouse, Lever and Ashby board identifiers.
   - Add board validation and admin approval.
   - Scan approved boards automatically.
   - Add additional ATS integrations only after their APIs and terms are reviewed.
   Deliverable: A growing registry of authorized company job boards.
3. Phase 6C — Job search ingestion and enrichment
   - Integrate Tavily Search and permitted Extract operations.
   - Implement structured result normalization.
   - Add JobPosting JSON-LD extraction.
   - Add search-result classification.
   - Extract email application instructions.
   - Preserve source evidence and provenance.
   - Reuse your existing validation and deduplication services.
   Deliverable: Search results become validated canonical job records.
4. Phase 6D — HR email and hiring-post discovery
   - Build dedicated email-intent query templates.
   - Extract normal and obfuscated email addresses.
   - Classify application emails versus general contacts.
   - Add source evidence and risk review.
   - Add user-submitted post import.
   - Keep LinkedIn and other restricted sources out of unauthorized automated ingestion.
   Deliverable: A dedicated, searchable collection of email-application opportunities.
5. Phase 6E — Additional authorized job sources
   - Evaluate Adzuna and Jooble APIs.
   - Add RSS connectors.
   - Add Hacker News hiring threads.
   - Add authorized community feeds.
   - Add user-submitted job posts.
   - Implement individual source checkpoints and failure recovery.
   Deliverable: More independent job discovery channels.
6. Phase 6F — Search optimization and observability
   - Track jobs discovered per provider.
   - Track relevant versus irrelevant results.
   - Measure HR email discovery rate.
   - Measure duplicate rate.
   - Track source coverage and scan failures.
   - Optimize query templates based on actual results.
   - Build an admin discovery dashboard.
   Deliverable: Measurable discovery coverage and continuous improvement.
7. Phase 7 — Gmail integration for users
   - Ask each user to connect Gmail using the existing send-only OAuth flow.
   - Reuse the existing versioned consent, encrypted token, and durable outbox controls.
   - Explain that connecting Gmail and opting into automatic applications are separate choices.
   - Show per-user Gmail connection and automatic-send permission state on the Applications page, with a direct link to the existing Email access Settings panel.
   - Keep connect, pause, resume, withdraw, and disconnect actions in the existing Settings controls.
   Deliverable: Users can connect their Gmail account under the existing least-privilege and consent controls.

12. What I would implement first
Recommended immediate task
Phase 6A: Provider Integration and Intelligent Query Engine.

I would not immediately start implementing more scrapers or adding random websites.

First, make sure the existing search architecture can efficiently discover jobs from both configured providers and that its results are correctly routed.

The following implementation brief is what I recommend giving your coding AI.
13. Implementation instructions for your coding AI
Auto-Applier — Phase 6A: Intelligent Multi-Provider Job Discovery Engine
Objective
Extend the existing Auto-Applier discovery architecture to use both Tavily Search API and Brave Search API.

Do not replace the existing architecture, database models, scheduler, extraction services, validation services, deduplication, matching engine, or application workflow.

First inspect the repository and document the actual existing implementation. Reuse existing services wherever possible.
1. Provider integration
Inspect the existing Brave adapter and implement or complete a Tavily adapter.

Create a common provider interface with:
- search(query, options)
- getUsage()
- healthCheck()
- normalizeResponse(response)
Use provider-specific implementations.

Tavily:
- Primary provider for permitted persistent discovery ingestion.
- Support search depth, result limits, domain filters and freshness options.
- Use extraction only when necessary and when the publisher's content-use requirements permit it.
- Record provider-reported credit consumption.
Brave:
- Supplementary search and source discovery.
- Support web search and freshness options.
- Results must remain transient under standard terms.
- Do not persist Brave search results, snippets or derivative job records without appropriate custom storage rights.
- Do not route Brave output into the existing persistent job extraction pipeline unless those rights have been obtained.
Do not silently fall back from Tavily to persistent Brave ingestion.
2. Query generation
Extend the existing query generation service.

Generate query groups for:
1. Job roles.
2. Required skills.
3. Experience ranges.
4. Locations.
5. Remote and hybrid opportunities.
6. Graduation/passout years.
7. Email-based job applications.
8. Walk-in drives.
9. Company career pages.
10. ATS job boards.
Include phrases such as:
- Send your resume to
- Email your CV
- Share your updated resume
- Apply by sending your resume
- Interested candidates can mail
- Contact HR at
Use role and skill synonyms.

Do not require every candidate attribute to appear in a search query.
3. Candidate cohorts
Do not run separate searches for every user.

Group compatible candidate requirements into reusable search cohorts.

Use the existing confirmed profile data and search only with non-identifying criteria.

Search results must be shared through the central job database and evaluated individually using the existing matching engine.
4. Provider router and query prioritization
Implement a ProviderRouter and QueryPriorityEngine.

Prioritize:
- New and unseen queries.
- High-demand roles.
- Relevant locations.
- HR email application opportunities.
- Newly discovered company boards.
Avoid repeating equivalent queries.

Use provider-specific query policies and permissions.
5. Credit and usage management
Implement monthly provider usage tracking.

Read actual provider usage information wherever available.

Maintain configurable monthly limits, safety reserves, operation budgets and alerts.

Do not assume every Tavily operation costs one credit.

Stop requests when the configured provider budget is exhausted.

Do not bypass provider limits or use multiple accounts to evade quotas.
6. Search result processing
For Tavily results:
- Normalize URL and source identity.
- Classify result type.
- Identify potential job postings and company career pages.
- Identify ATS board URLs.
- Preserve provider metadata.
- Send eligible results through existing permitted-source extraction and validation.
- Store canonical jobs and permitted observations.
For Brave results:
- Use results transiently.
- Do not persist their search content or derived records under standard terms.
- Use them for permitted source discovery and transient display only.
- Keep persistent ingestion disabled until the appropriate storage agreement exists.
7. Database
Inspect existing models before adding migrations.

Reuse:
- Existing jobs.
- Existing source registry.
- Existing source observations.
- Existing scan checkpoints.
- Existing discovery runs.
Add only missing provider usage, query history or execution metadata tables.

Do not create duplicate job or user tables.
8. Scheduler
Extend the existing scheduler.

Support:
- Configurable intervals.
- Distributed locking.
- Query rotation.
- Provider quotas.
- Bounded concurrency.
- Timeouts.
- Retry and backoff.
- Partial failure recovery.
- Checkpoint management.
Do not schedule the same query concurrently.
9. Testing
Use mocked Tavily and Brave responses.

Test:
- Provider routing.
- Query generation.
- Cohort generation.
- Duplicate query prevention.
- Provider budget exhaustion.
- Tavily extraction handling.
- Brave transient-result enforcement.
- Provider failures.
- Scheduler recovery.
- Existing database compatibility.
Do not send live emails or enable automatic applications as part of this phase.
10. Acceptance criteria
Phase 6A is complete only when:
1. Both configured API providers can be called through the provider abstraction.
2. Tavily can produce permitted normalized discovery results.
3. Brave cannot accidentally write search results or derived jobs to persistent storage.
4. Queries are generated dynamically.
5. Candidate cohorts reduce redundant searches.
6. Monthly usage is tracked.
7. Existing jobs and matching services continue working.
8. Existing tests pass.
9. New tests cover all provider and permission cases.
10. No existing functionality is removed or replaced.
At completion, provide:
- Files modified.
- New files created.
- Database migrations.
- API endpoints added.
- Tests executed and results.
- Provider configuration required.
- Remaining limitations.
- Exact next implementation phase.
Do not claim live job discovery is operational merely because mocked tests pass.




14. Final acceptance: how will we know the system is actually working?
After Phase 6A through 6F, your admin dashboard should expose meaningful metrics.

I recommend tracking these:
Metric	What it tells you
Total search queries	Discovery activity
Tavily credits consumed	Search budget
Brave requests consumed	Supplementary usage
Total search results	Raw discovery volume
Relevant job results	Search quality
New canonical jobs	Actual job growth
Duplicate results	Search redundancy
Email application jobs	HR-email opportunity coverage
Portal application jobs	Other application opportunities
Unknown posting dates	Freshness uncertainty
Sources successfully scanned	Source reliability
Jobs matched per user	Candidate relevance
For example, an admin dashboard might eventually show:
Job Discovery Monitoring
Illustrative dashboard — not actual live data—
Discovered jobs

—
New jobs today

—
HR email jobs

—
Registered sources


Provider health
Tavily
Not verified live

Brave
Not verified live

ATS connectors
Board registration pending

Replace these placeholders with actual database and provider telemetry. Never display illustrative figures as live results.
15. My final recommendation
There is one important distinction in your current progress:
- You have implemented the foundation for finding, validating, matching and automatically applying to jobs.
- You have not yet operationalized broad, recurring job discovery.
- Your biggest remaining opportunity is increasing the number of authorized sources and the quality of queries, not changing your application-sending architecture.
I would prioritize the work in this order:
1. Intelligent Tavily + Brave provider routing.
2. Dynamic query generation and candidate cohorts.
3. Automated company and ATS board discovery.
4. HR-email-specific job discovery.
5. Additional authorized sources.
6. Search quality analytics and optimization.
7. gmail integration.
