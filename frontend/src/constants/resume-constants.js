export const MAX_RESUME_UPLOAD_MEGABYTES = 10
export const MAX_RESUME_UPLOAD_BYTES = MAX_RESUME_UPLOAD_MEGABYTES * 1024 * 1024
export const RESUME_MAX_UPLOAD_LABEL = `${MAX_RESUME_UPLOAD_MEGABYTES} MB`
export const ALLOWED_RESUME_EXTENSIONS = new Set(['pdf', 'docx', 'rtf'])
export const RESUME_UPLOAD_ACCEPT = '.pdf,.docx,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,text/rtf'
export const RESUME_PROCESSING_CONSENT_MESSAGE = 'Agree to have Auto-Applier extract resume details before uploading.'
export const RESUME_PROCESSING_CONSENT_COPY = 'I agree to have Auto-Applier extract details from this resume on its backend. No external AI provider receives the document. Extracted details wait for my review before they are saved to my profile.'
export const RESUME_TOO_LARGE_MESSAGE = `Resume files must be ${RESUME_MAX_UPLOAD_LABEL} or smaller.`
