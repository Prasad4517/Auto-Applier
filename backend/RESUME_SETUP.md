# Resume processing and candidate profiles

## Configuration

Resume parsing uses no API key, Ollama installation, paid model, or external AI provider. It extracts document text locally in the Node.js backend, applies deterministic field rules, validates every extracted value against source text, and waits for the candidate to review before saving a profile.

The application accepts PDF, DOCX, and RTF files up to 10 MB. Use a text-based PDF when possible. PDF pages without selectable text use local Tesseract OCR. Mammoth extracts raw text from DOCX files; it does not convert PDFs or RTF files. RTF is read by a dedicated local RTF text parser. The same field extraction and validation pipeline runs after each format-specific reader.

No resume parsing configuration is required. `OPENAI_API_KEY` and `OPENAI_MODEL` in `backend/.env` remain for public job-page extraction in discovery only; they are not read by the resume parser. `BRAVE_SEARCH_API_KEY` remains for public web search only.

Apply `src/migrations/20261220190000000-add-resume-review-and-processing-fields.js` after the existing core-table migrations, then apply `src/migrations/20261221190000000-add-candidate-social-profile-links.js` and `src/migrations/20261221191000000-add-resume-ai-processing-consent.js`. The last migration's legacy column records consent to process resume text; it does not mean that a paid AI provider is used.

Use Node.js 20.16 or later. The parser dependencies are in `package.json` and `package-lock.json`.

Local development defaults to `RESUME_MALWARE_SCAN=off` so the feature can be exercised without a local antivirus installation. Set it to `optional` to try ClamAV when available. Production requires `RESUME_MALWARE_SCAN=required` and a working ClamAV `clamscan` executable; the app refuses to start with a weaker mode. A required scanner that becomes unavailable leaves processing failed and blocks file download until the scan succeeds.

OCR uses Tesseract.js with the configured language. On first use, Tesseract may download language data; deployments without outbound access should provide the trained data locally and configure the Tesseract language path.

## Processing behavior

The authenticated upload API checks file extension, declared MIME type, signature, DOCX archive entries, expanded archive size, RTF structure, PDF page count, and PDF dimensions. The original file gets a random storage name under private `backend/storage/resumes` (or `RESUME_STORAGE_DIR`) and is never served as a static asset.

After a database row is stored as `pending`, the database-backed worker claims it using a row lock. Stale `processing` rows can be reclaimed after `RESUME_STALE_PROCESSING_MS`. No Redis service is required. One worker processes one resume at a time per API process; MariaDB row locks coordinate multiple API processes.

PDF pages without enough selectable text use OCR. PDF resumes are limited to 25 pages and extracted text to 100,000 characters by default. DOCX files are checked for excessive entry counts, expansion, compression ratio, encryption, and unsafe paths. Malformed or unsupported RTF is rejected before its text can enter extraction.

The field parser uses section headings, contact patterns, a maintained technical skill dictionary, and date/title/education heuristics. It does not infer absent personal details. Missing scalar values stay `null`; missing collections stay empty. It attaches source evidence and rule-based confidence to extracted values. The backend rejects evidence that is not present in the extracted document text, validates profile URLs and dates, and normalizes a small allowlist of skill aliases. Rule parsing can miss or misclassify content in unusual layouts, so the review screen is required and candidates must verify every field. Experience totals are calculated only from reviewed employment dates.

Before upload, the frontend asks for consent to extract resume details. Parsed text stays in the backend and MariaDB; no external AI provider receives it. Extraction only moves a resume to `review_required`. It does not change `user_profiles`. Confirmation writes user-reviewed values; replacing an existing profile requires explicit confirmation.

## API

All endpoints below require a verified authenticated session:

- `POST /api/resumes/upload` — multipart fields `resume` and `resumeProcessingConsent=true`; consent is required and timestamped. Returns `202` with the new resume ID and status.
- `GET /api/resumes` — list the current user's resumes.
- `GET /api/resumes/:resumeId/status` — status and safe processing message.
- `GET /api/resumes/:resumeId/extracted-data` — extraction for review, with evidence and confidence.
- `GET /api/resumes/:resumeId/file` — owner-only file download after malware-scan rules allow it.
- `POST /api/resumes/:resumeId/retry` — retry a failed, non-infected file.
- `PUT /api/resumes/:resumeId/confirm` — save edited profile data and mark the resume `completed`.
- `DELETE /api/resumes/:resumeId` — delete a resume that is not referenced by a job match or application.
- `GET /api/profile` and `PUT /api/profile` — read or manually update the confirmed profile.

Keep resume files, extracted text, and evidence private. Limit access to the backend and MariaDB, set a retention/deletion policy, and avoid logging document text. For production, use private object storage with encryption and lifecycle policies rather than a local container filesystem.
