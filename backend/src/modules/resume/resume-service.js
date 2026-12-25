'use strict';

const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const AppError = require('../../errors/app-error');
const resumeSettings = require('../../config/resume-settings');
const { Application, JobMatch, Resume, UserProfile, sequelize } = require('../../models');
const { PROFILE_LINK_FIELDS, RESUME_PROFILE_DRAFT_SOURCE } = require('../../constants/resume-constants');
const { profileFromExtraction } = require('./resume-profile-mapper');
const { profileSchema } = require('./resume-schema');
const { calculateExperience, normalizeSkillName } = require('./resume-validator');
const {
  removeOriginal,
  resolveStoragePath,
  storeOriginal,
  validateResumeFile,
} = require('./resume-storage');

const PROCESSING_MESSAGES = {
  MALWARE_DETECTED: 'The uploaded file did not pass the security scan. Delete it and upload a clean copy.',
  MALWARE_SCANNER_UNAVAILABLE: 'The required file security scanner is unavailable. Contact the administrator or retry later.',
  DOCUMENT_TEXT_EMPTY: 'No readable resume text was found. Try a clearer or text-based copy.',
  DOCUMENT_TEXT_TOO_LONG: 'This resume contains more text than the parser supports.',
  PDF_PAGE_LIMIT_EXCEEDED: `Resume PDFs are limited to ${resumeSettings.maxPdfPages} pages.`,
  PDF_PAGE_DIMENSIONS_UNSAFE: 'A PDF page is larger than the supported OCR dimensions. Upload a newly exported copy.',
  DOCUMENT_FORMAT_UNSUPPORTED: 'This resume format is not supported.',
  DOCUMENT_PARSE_FAILED: 'The resume could not be read. Try exporting it as a new PDF, DOCX, or RTF file.',
  RULE_EXTRACTION_INVALID: 'The resume parser could not prepare a safe review. Retry or upload a clearer copy.',
  RESUME_PROCESSING_CONSENT_REQUIRED: 'Agree to have Auto-Applier extract resume details before uploading.',
  PROCESSING_ATTEMPTS_EXHAUSTED: 'Resume processing stopped after repeated errors. Retry or upload a new copy.',
};

function processingMessage(code) {
  return PROCESSING_MESSAGES[code] || 'Resume processing failed. Retry or upload a different file.';
}

function resumeListDto(resume) {
  return {
    id: resume.id,
    originalFilename: resume.original_filename,
    fileType: resume.file_type,
    fileSize: resume.file_size === null ? null : Number(resume.file_size),
    status: resume.parsing_status,
    isPrimary: resume.is_primary,
    processingError: resume.processing_error_code ? processingMessage(resume.processing_error_code) : null,
    createdAt: resume.created_at,
    updatedAt: resume.updated_at,
  };
}

function isValidMonth(value) {
  return value === null || /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function isValidDate(value) {
  if (value === null) return true;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return true;
  const match = /^(\d{4})-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1
    && date.getUTCDate() === Number(match[3]);
}

function normalizedText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function uniqueStrings(values) {
  const seen = new Set();
  return values.map((value) => value.trim()).filter((value) => {
    const key = value.toLocaleLowerCase('en');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function prepareProfile(input) {
  const result = profileSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
    throw new AppError(400, 'PROFILE_VALIDATION_ERROR', 'Check the profile fields and try again.', details);
  }
  const profile = result.data;
  const currentMonth = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
  const errors = [];
  let phone = normalizedText(profile.phone);
  if (phone) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      errors.push({ field: 'phone', message: 'Enter a phone number with 7 to 15 digits.' });
    } else {
      phone = `${phone.startsWith('+') ? '+' : ''}${digits}`;
    }
  }
  for (const field of PROFILE_LINK_FIELDS) {
    const value = normalizedText(profile[field]);
    if (!value) continue;
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid URL');
    } catch (error) {
      errors.push({ field, message: 'Enter a valid HTTP or HTTPS profile URL.' });
    }
  }
  const workExperience = profile.work_experience.map((work, index) => {
    const startDate = normalizedText(work.start_date);
    const endDate = normalizedText(work.end_date);
    if (!isValidMonth(startDate)) errors.push({ field: `work_experience.${index}.start_date`, message: 'Use YYYY-MM for the start date.' });
    if (!isValidMonth(endDate)) errors.push({ field: `work_experience.${index}.end_date`, message: 'Use YYYY-MM for the end date.' });
    if ((startDate && startDate > currentMonth) || (endDate && endDate > currentMonth)) {
      errors.push({ field: `work_experience.${index}`, message: 'Employment dates cannot be in the future.' });
    }
    if (work.is_current && endDate) errors.push({ field: `work_experience.${index}.end_date`, message: 'A current position cannot have an end date.' });
    if (startDate && endDate && endDate < startDate) {
      errors.push({ field: `work_experience.${index}.end_date`, message: 'The end date cannot be before the start date.' });
    }
    return {
      ...work,
      company: normalizedText(work.company),
      title: normalizedText(work.title),
      start_date: startDate,
      end_date: endDate,
      responsibilities: uniqueStrings(work.responsibilities),
      technologies: uniqueStrings(work.technologies.map(normalizeSkillName)),
    };
  }).filter((work) => work.company || work.title || work.start_date || work.end_date
    || work.responsibilities.length > 0 || work.technologies.length > 0);
  const latestAllowedYear = new Date().getUTCFullYear() + 8;
  for (const [index, item] of profile.education.entries()) {
    if (item.passing_year !== null && item.passing_year > latestAllowedYear) {
      errors.push({ field: `education.${index}.passing_year`, message: `Passing year must be no later than ${latestAllowedYear}.` });
    }
  }
  for (const [index, item] of profile.certifications.entries()) {
    const issueDate = normalizedText(item.issue_date);
    const expirationDate = normalizedText(item.expiration_date);
    if (!isValidDate(issueDate)) errors.push({ field: `certifications.${index}.issue_date`, message: 'Use YYYY-MM or YYYY-MM-DD for the issue date.' });
    if (!isValidDate(expirationDate)) errors.push({ field: `certifications.${index}.expiration_date`, message: 'Use YYYY-MM or YYYY-MM-DD for the expiration date.' });
    if (issueDate && expirationDate && expirationDate < issueDate) {
      errors.push({ field: `certifications.${index}.expiration_date`, message: 'Expiration date cannot be before the issue date.' });
    }
  }
  for (const [index, item] of profile.projects.entries()) {
    const url = normalizedText(item.project_url);
    if (url) {
      try {
        const parsed = new URL(url);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid protocol');
      } catch (error) {
        errors.push({ field: `projects.${index}.project_url`, message: 'Enter a valid HTTP or HTTPS URL.' });
      }
    }
  }
  if (errors.length) throw new AppError(400, 'PROFILE_VALIDATION_ERROR', 'Check the profile fields and try again.', errors);

  const experience = calculateExperience(workExperience.map((work) => ({
    start_date: { value: work.start_date },
    end_date: { value: work.end_date },
    is_current: { value: work.is_current },
    employment_type: { value: work.employment_type },
  })));

  return {
    full_name: normalizedText(profile.full_name),
    headline: normalizedText(profile.headline),
    summary: normalizedText(profile.summary),
    phone,
    current_location: normalizedText(profile.current_location),
    linkedin_url: normalizedText(profile.linkedin_url),
    github_url: normalizedText(profile.github_url),
    portfolio_url: normalizedText(profile.portfolio_url),
    current_job_title: normalizedText(profile.current_job_title),
    total_experience_months: experience.total,
    full_time_experience_months: experience.fullTime,
    internship_experience_months: experience.internship,
    skills: uniqueStrings(profile.skills.map((skill) => normalizeSkillName(skill.name))).map((name) => {
      const original = profile.skills.find((skill) => normalizeSkillName(skill.name).toLocaleLowerCase('en') === name.toLocaleLowerCase('en'));
      return { name, category: normalizedText(original?.category) };
    }),
    work_experience: workExperience,
    education: profile.education.map((item) => ({ ...item, institution: normalizedText(item.institution), degree: normalizedText(item.degree), specialization: normalizedText(item.specialization), grade: normalizedText(item.grade) }))
      .filter((item) => item.institution || item.degree || item.specialization || item.passing_year || item.grade),
    projects: profile.projects.map((item) => ({ ...item, name: normalizedText(item.name), description: normalizedText(item.description), technologies: uniqueStrings(item.technologies.map(normalizeSkillName)), project_url: normalizedText(item.project_url) }))
      .filter((item) => item.name || item.description || item.technologies.length > 0 || item.project_url),
    certifications: profile.certifications.map((item) => ({ ...item, name: normalizedText(item.name), issuer: normalizedText(item.issuer), issue_date: normalizedText(item.issue_date), expiration_date: normalizedText(item.expiration_date) }))
      .filter((item) => item.name || item.issuer || item.issue_date || item.expiration_date),
    preferred_roles: uniqueStrings(profile.preferred_roles),
    preferred_locations: uniqueStrings(profile.preferred_locations),
  };
}

function profileDto(profile) {
  if (!profile) {
    return {
      exists: false,
      profile: {
        full_name: null,
        headline: null,
        summary: null,
        phone: null,
        current_location: null,
        linkedin_url: null,
        github_url: null,
        portfolio_url: null,
        current_job_title: null,
        total_experience_months: null,
        full_time_experience_months: null,
        internship_experience_months: null,
        skills: [], work_experience: [], education: [], projects: [], certifications: [], preferred_roles: [], preferred_locations: [],
      },
    };
  }
  const { id, user_id: userId, created_at: createdAt, updated_at: updatedAt, ...values } = profile.get({ plain: true });
  return { exists: true, profile: values };
}

async function uploadResume(userId, file, processingConsent) {
  if (processingConsent !== true) {
    throw new AppError(400, 'RESUME_PROCESSING_CONSENT_REQUIRED', 'Agree to have Auto-Applier extract resume details before uploading.');
  }
  const validated = await validateResumeFile(file);
  const resumeId = randomUUID();
  const key = await storeOriginal(userId, resumeId, validated.extension, file.buffer);
  try {
    const resume = await Resume.create({
      id: resumeId,
      user_id: userId,
      original_filename: validated.originalFilename,
      storage_key: key,
      file_type: validated.fileType,
      file_size: file.buffer.length,
      parsing_status: 'pending',
      malware_scan_status: 'pending',
      ai_processing_consent_at: new Date(),
    });
    return resumeListDto(resume);
  } catch (error) {
    await removeOriginal(key).catch(() => {});
    throw error;
  }
}

async function listResumes(userId) {
  const resumes = await Resume.findAll({
    where: { user_id: userId },
    attributes: ['id', 'original_filename', 'file_type', 'file_size', 'parsing_status', 'is_primary', 'processing_error_code', 'created_at', 'updated_at'],
    order: [['created_at', 'DESC']],
  });
  return resumes.map(resumeListDto);
}

async function findOwnedResume(userId, resumeId, attributes) {
  const resume = await Resume.findOne({
    where: { id: resumeId, user_id: userId },
    ...(attributes ? { attributes } : {}),
  });
  if (!resume) throw new AppError(404, 'RESUME_NOT_FOUND', 'Resume not found.');
  return resume;
}

async function getResumeStatus(userId, resumeId) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'parsing_status', 'processing_error_code', 'malware_scan_status', 'processing_attempts']);
  return {
    resumeId: resume.id,
    status: resume.parsing_status,
    processingError: resume.processing_error_code ? processingMessage(resume.processing_error_code) : null,
    malwareScanStatus: resume.malware_scan_status,
    attempts: resume.processing_attempts,
  };
}

async function getExtractedData(userId, resumeId) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'parsing_status', 'extracted_data']);
  if (!['review_required', 'completed'].includes(resume.parsing_status) || !resume.extracted_data) {
    throw new AppError(409, 'RESUME_NOT_READY_FOR_REVIEW', 'Resume extraction is not ready for review yet.');
  }
  return { resumeId: resume.id, status: resume.parsing_status, extractedData: resume.extracted_data };
}

async function retryResume(userId, resumeId) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'parsing_status', 'malware_scan_status', 'processing_attempts', 'processing_started_at', 'next_attempt_at', 'processing_error_code']);
  if (resume.parsing_status !== 'failed') {
    throw new AppError(409, 'RESUME_NOT_RETRYABLE', 'Only a failed resume can be retried.');
  }
  if (resume.malware_scan_status === 'infected') {
    throw new AppError(409, 'RESUME_BLOCKED_BY_SCAN', 'Delete this file and upload a clean resume.');
  }
  await resume.update({
    parsing_status: 'pending',
    processing_attempts: 0,
    processing_started_at: null,
    next_attempt_at: null,
    processing_error_code: null,
    malware_scan_status: 'pending',
  });
  return resumeListDto(resume);
}

async function getResumeFile(userId, resumeId) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'storage_key', 'original_filename', 'file_type', 'malware_scan_status']);
  if (resume.malware_scan_status === 'pending' || resume.malware_scan_status === 'infected'
    || (resumeSettings.malwareMode === 'required' && resume.malware_scan_status !== 'clean')) {
    throw new AppError(409, 'RESUME_FILE_NOT_AVAILABLE', 'The resume file is not available until its security scan is complete.');
  }
  return {
    path: resolveStoragePath(resume.storage_key),
    filename: resume.original_filename,
    contentType: ({ pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', rtf: 'application/rtf', txt: 'text/plain; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' })[resume.file_type],
  };
}

async function deleteResume(userId, resumeId) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'storage_key', 'is_primary']);
  const key = resume.storage_key;
  try {
    await sequelize.transaction(async (transaction) => {
      const [matches, applications] = await Promise.all([
        JobMatch.count({ where: { resume_id: resume.id, user_id: userId }, transaction }),
        Application.count({ where: { resume_id: resume.id, user_id: userId }, transaction }),
      ]);
      if (matches > 0 || applications > 0) {
        throw new AppError(409, 'RESUME_IN_USE', 'This resume is linked to job matches or applications and cannot be deleted.');
      }
      await resume.destroy({ transaction });
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error.name === 'SequelizeForeignKeyConstraintError' || error.original?.code === 'ER_ROW_IS_REFERENCED_2') {
      throw new AppError(409, 'RESUME_IN_USE', 'This resume is linked to job matches or applications and cannot be deleted.');
    }
    throw error;
  }
  await removeOriginal(key).catch((error) => {
    console.error(`Private resume cleanup failed (${error.code || 'STORAGE_ERROR'}); resume ${resumeId}.`);
  });
  if (resume.is_primary) {
    const replacement = await Resume.findOne({
      where: { user_id: userId, parsing_status: 'completed' },
      order: [['created_at', 'DESC']],
    });
    if (replacement) await replacement.update({ is_primary: true });
  }
}

async function confirmResume(userId, resumeId, input) {
  const resume = await findOwnedResume(userId, resumeId, ['id', 'user_id', 'parsing_status']);
  if (resume.parsing_status !== 'review_required') {
    throw new AppError(409, 'RESUME_NOT_READY_FOR_CONFIRMATION', 'Only a parsed resume waiting for review can update the profile.');
  }
  if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'profile')) {
    throw new AppError(400, 'PROFILE_REQUIRED', 'Submit the reviewed profile to continue.');
  }
  const profileValues = prepareProfile(input.profile);
  await sequelize.transaction(async (transaction) => {
    const currentResume = await Resume.findOne({
      where: { id: resumeId, user_id: userId, parsing_status: 'review_required' },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!currentResume) throw new AppError(409, 'RESUME_NOT_READY_FOR_CONFIRMATION', 'Only a parsed resume waiting for review can update the profile.');
    const existingProfile = await UserProfile.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE });
    if (existingProfile && input.replaceExistingProfile !== true) {
      throw new AppError(409, 'PROFILE_REPLACEMENT_CONFIRMATION_REQUIRED', 'Confirm that you want to replace the existing profile.');
    }
    if (existingProfile) {
      await existingProfile.update(profileValues, { transaction });
    } else {
      await UserProfile.create({ user_id: userId, ...profileValues }, { transaction });
    }
    await Resume.update({ is_primary: false }, { where: { user_id: userId, is_primary: true }, transaction });
    await currentResume.update({ parsing_status: 'completed', is_primary: true, processing_error_code: null }, { transaction });
  });
  return { resumeId: resume.id, status: 'completed', profile: profileDto(await UserProfile.findOne({ where: { user_id: userId } })).profile };
}

async function getProfile(userId) {
  const profile = await UserProfile.findOne({ where: { user_id: userId } });
  if (profile) return profileDto(profile);

  const resume = await Resume.findOne({
    where: {
      user_id: userId,
      parsing_status: { [Op.in]: ['review_required', 'completed'] },
      extracted_data: { [Op.ne]: null },
    },
    attributes: ['id', 'extracted_data'],
    order: [['created_at', 'DESC']],
  });
  if (!resume?.extracted_data) return profileDto(null);

  try {
    const draft = prepareProfile(profileFromExtraction(resume.extracted_data));
    console.info('Candidate profile fields prefilled from a processed resume draft.');
    return {
      exists: false,
      source: RESUME_PROFILE_DRAFT_SOURCE,
      profile: { ...profileDto(null).profile, ...draft },
    };
  } catch (error) {
    console.error('Candidate profile resume prefill was skipped because extracted data failed profile validation.');
    return profileDto(null);
  }
}

async function updateProfile(userId, input) {
  const profileValues = prepareProfile(input);
  return sequelize.transaction(async (transaction) => {
    const existingProfile = await UserProfile.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE });
    const profile = existingProfile
      ? await existingProfile.update(profileValues, { transaction })
      : await UserProfile.create({ user_id: userId, ...profileValues }, { transaction });
    return profileDto(profile);
  });
}

module.exports = {
  confirmResume,
  deleteResume,
  getExtractedData,
  getProfile,
  getResumeFile,
  getResumeStatus,
  listResumes,
  processingMessage,
  retryResume,
  updateProfile,
  uploadResume,
};
