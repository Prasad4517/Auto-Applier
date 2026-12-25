'use strict';

const { Op } = require('sequelize');
const { Resume, sequelize } = require('../../models');
const resumeSettings = require('../../config/resume-settings');
const { ResumeProcessingError } = require('./resume-processing-error');
const { extractCandidateData } = require('./resume-extraction-service');
const { parseResume } = require('./resume-parser');
const { validateAndNormalizeExtraction } = require('./resume-validator');
const { resolveStoragePath } = require('./resume-storage');
const { scanResumeFile } = require('./resume-malware-scanner');

async function claimNextResume() {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - resumeSettings.staleProcessingMs);
  return sequelize.transaction(async (transaction) => {
    const resume = await Resume.findOne({
      where: {
        [Op.or]: [
          {
            parsing_status: 'pending',
            [Op.or]: [
              { next_attempt_at: null },
              { next_attempt_at: { [Op.lte]: now } },
            ],
          },
          {
            parsing_status: 'processing',
            [Op.or]: [
              { processing_started_at: null },
              { processing_started_at: { [Op.lt]: staleBefore } },
            ],
          },
        ],
      },
      order: [['created_at', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
      skipLocked: true,
    });
    if (!resume) return null;
    if (resume.processing_attempts >= resumeSettings.maxAttempts) {
      await resume.update({
        parsing_status: 'failed',
        processing_started_at: null,
        next_attempt_at: null,
        processing_error_code: 'PROCESSING_ATTEMPTS_EXHAUSTED',
      }, { transaction });
      return null;
    }
    await resume.update({
      parsing_status: 'processing',
      processing_attempts: resume.processing_attempts + 1,
      processing_started_at: now,
      next_attempt_at: null,
      processing_error_code: null,
    }, { transaction });
    return resume;
  });
}

async function failResume(resume, error) {
  const processingError = error instanceof ResumeProcessingError
    ? error
    : new ResumeProcessingError('PROCESSING_FAILED', 'Resume processing failed. Retry or upload a different file.');
  const attempts = resume.processing_attempts;
  const shouldRetry = processingError.retryable && attempts < resumeSettings.maxAttempts;
  const delay = resumeSettings.retryBaseMs * (2 ** Math.max(0, attempts - 1));
  await resume.update({
    parsing_status: shouldRetry ? 'pending' : 'failed',
    processing_started_at: null,
    next_attempt_at: shouldRetry ? new Date(Date.now() + delay) : null,
    processing_error_code: processingError.code,
  });
  console.error(`Resume processing failed (${processingError.code}); resume ${resume.id}.`);
}

async function processResume(resume) {
  try {
    const filePath = resolveStoragePath(resume.storage_key);
    const scan = await scanResumeFile(filePath);
    await resume.update({ malware_scan_status: scan.status });
    if (!scan.allowed) {
      throw new ResumeProcessingError('MALWARE_DETECTED', 'The uploaded file did not pass the security scan.', false);
    }

    const fileBuffer = await require('node:fs/promises').readFile(filePath);
    const parsedText = await parseResume(fileBuffer, resume.file_type);
    await resume.update({ parsed_text: parsedText });
    const extracted = await extractCandidateData(parsedText);
    const normalized = validateAndNormalizeExtraction(extracted, parsedText);
    await resume.update({
      parsing_status: 'review_required',
      parsed_text: parsedText,
      extracted_data: normalized,
      processing_started_at: null,
      next_attempt_at: null,
      processing_error_code: null,
    });
    console.info('Resume extraction completed.', {
      resumeId: resume.id,
      skills: normalized.skills.length,
      workExperience: normalized.work_experience.length,
      education: normalized.education.length,
      projects: normalized.projects.length,
      certifications: normalized.certifications.length,
      warnings: normalized.warnings.length,
    });
  } catch (error) {
    if (error instanceof ResumeProcessingError && error.code === 'MALWARE_DETECTED') {
      await resume.update({
        parsing_status: 'failed',
        processing_started_at: null,
        next_attempt_at: null,
        processing_error_code: error.code,
      });
      console.error(`Resume security scan rejected resume ${resume.id}.`);
      return;
    }
    await failResume(resume, error);
  }
}

function startResumeWorker() {
  let stopped = false;
  let running = null;
  async function poll() {
    if (stopped || running) return running;
    running = (async () => {
      const resume = await claimNextResume();
      if (resume) await processResume(resume);
    })().catch((error) => {
      const code = error.original?.code || error.parent?.code || error.code || 'WORKER_ERROR';
      console.error(`Resume worker database operation failed (${code}).`);
    }).finally(() => {
      running = null;
    });
    return running;
  }
  const timer = setInterval(() => { void poll(); }, resumeSettings.workerPollMs);
  timer.unref?.();
  void poll();
  return async function stopResumeWorker() {
    stopped = true;
    clearInterval(timer);
    if (running) await running;
  };
}

module.exports = { startResumeWorker };
