'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const AppError = require('../../errors/app-error');
const { MAX_IMPORTED_POST_CHARACTERS } = require('../../constants/discovery-constants');
const { extractPageContent, ContentExtractionError } = require('./content-extractor');
const { extractOpportunity, OpportunityExtractionError } = require('./opportunity-extractor');
const { validateExtraction } = require('./opportunity-validator');
const { findEmailApplication, stripMarkup } = require('./job-extraction');
const { normalizeJobPosting } = require('./normalize-job-posting');
const { saveNormalizedJob } = require('./multi-source-service');
const { jobFromValidatedOpportunity } = require('./search-result-ingestion-service');
const discoveryService = require('./discovery-service');

const importSchema = z.object({
  url: z.string().trim().min(1).max(2048).optional(),
  text: z.string().trim().min(80).max(MAX_IMPORTED_POST_CHARACTERS).optional(),
}).strict().refine((value) => Boolean(value.url) !== Boolean(value.text), {
  message: 'Provide exactly one of url or text.',
});

function submittedSourceName(userId) {
  const ownerHash = crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 12);
  return `user_submission:${ownerHash}`;
}

async function importJob(userId, input) {
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) throw new AppError(400, 'INVALID_JOB_IMPORT', 'Provide either a public approved-source URL or job post text between 80 and 100,000 characters.');
  const isUrl = Boolean(parsed.data.url);
  let page;
  try {
    page = isUrl
      ? await extractPageContent(parsed.data.url)
      : { canonicalUrl: null, title: '', metaDescription: '', text: stripMarkup(parsed.data.text) };
  } catch (error) {
    if (error instanceof ContentExtractionError) {
      if (error.code === 'SOURCE_HOST_NOT_APPROVED' || error.code === 'SOURCE_TERMS_RESTRICTED') {
        throw new AppError(403, 'JOB_IMPORT_SOURCE_NOT_ALLOWED', 'This source cannot be imported. Use a source host that has been reviewed and added to the discovery allowlist.');
      }
      throw new AppError(422, 'JOB_IMPORT_SOURCE_UNAVAILABLE', 'The source page could not be retrieved under the configured source and robots rules.');
    }
    throw error;
  }

  const sourceName = submittedSourceName(userId);
  const sourceHost = page.canonicalUrl ? new URL(page.canonicalUrl).hostname.replace(/^www\./i, '').toLowerCase() : 'user-submission';
  if (page.text.trim().length < 80) {
    throw new AppError(422, 'JOB_IMPORT_NOT_VERIFIABLE', 'The submitted content is too short to verify a job and its application channel.');
  }
  const structuredJob = (page.structuredJobs || [])
    .map((entry) => normalizeJobPosting(entry, { sourceUrl: page.canonicalUrl, sourceName, sourceHost }))
    .find(Boolean);
  let normalized = structuredJob;
  if (!normalized) {
    let extracted;
    try { extracted = await extractOpportunity(page); } catch (error) {
      if (error instanceof OpportunityExtractionError) {
        if (error.code === 'OPENAI_NOT_CONFIGURED') throw new AppError(503, 'JOB_IMPORT_EXTRACTION_UNAVAILABLE', 'Job post import needs the configured extraction service.');
        throw new AppError(502, 'JOB_IMPORT_EXTRACTION_FAILED', 'The job post could not be interpreted reliably.');
      }
      throw error;
    }
    const deterministicEmail = findEmailApplication(page.text);
    if (deterministicEmail && extracted?.isHiring?.value === true
        && typeof extracted.title?.value === 'string' && typeof extracted.companyName?.value === 'string') {
      extracted.opportunityType = 'email_job';
      extracted.applicationMethod = 'email';
      extracted.hrEmail = { value: deterministicEmail.email, evidence: deterministicEmail.evidence };
    }
    const opportunity = validateExtraction(extracted, page.text, page.canonicalUrl, sourceHost, { allowMissingSourceUrl: !isUrl });
    if (!opportunity || !['email_job', 'job_posting'].includes(opportunity.type)) {
      throw new AppError(422, 'JOB_IMPORT_NOT_VERIFIABLE', 'The post did not contain a clearly supported active job with an application channel.');
    }
    const sourceJobId = crypto.createHash('sha256').update(`${userId}:${page.canonicalUrl || page.text}`).digest('hex');
    normalized = jobFromValidatedOpportunity(opportunity, page, {
      sourceName,
      sourceJobId,
      verificationStatus: isUrl ? 'verified_from_source' : 'pending_review',
      riskStatus: isUrl ? opportunity.riskStatus : 'review_required',
      riskFlags: isUrl ? opportunity.riskFlags : [...new Set([...(opportunity.riskFlags || []), 'USER_SUBMITTED_CONTENT'])],
    });
    normalized.field_evidence = {
      ...normalized.field_evidence,
      user_submission: { submitted_by_user_id: userId, source_url: page.canonicalUrl, content_review: isUrl ? 'source_fetched' : 'review_required' },
    };
  }

  if (!isUrl) {
    normalized.verification_status = 'pending_review';
    normalized.risk_status = 'review_required';
    normalized.risk_flags = [...new Set([...(normalized.risk_flags || []), 'USER_SUBMITTED_CONTENT'])];
    normalized.field_evidence = {
      ...(normalized.field_evidence || {}),
      user_submission: { submitted_by_user_id: userId, source_url: null, content_review: 'review_required' },
    };
  }
  if (isUrl && structuredJob) {
    normalized.field_evidence = {
      ...(normalized.field_evidence || {}),
      user_submission: { submitted_by_user_id: userId, source_url: page.canonicalUrl, content_review: 'source_fetched' },
    };
  }
  const saved = await saveNormalizedJob(null, normalized, new Date(), { sourceKind: 'user_submission', userId, sourceName });
  if (isUrl && saved.job.verification_status === 'verified_from_source') {
    await discoveryService.persistMatches(await discoveryService.loadProfiles(), saved.job, 'job');
  }
  return {
    job: saved.job,
    created: saved.created,
    review_required: saved.job.verification_status !== 'verified_from_source' || saved.job.risk_status !== 'clear',
  };
}

module.exports = { importJob };
