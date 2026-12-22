'use strict';

const crypto = require('node:crypto');

function safeHeader(value) {
  return String(value || '').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function base64Lines(value) {
  const base64 = Buffer.from(value, 'utf8').toString('base64');
  return base64.match(/.{1,76}/g)?.join('\r\n') || '';
}

function base64Url(value) {
  return Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function canonicalHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function safeAttachmentFilename(value) {
  const leaf = String(value || 'resume.pdf').split(/[\\/]/).pop().normalize('NFKC');
  return leaf.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'resume.pdf';
}

function compactText(value, maxLength = 1000) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, maxLength) : '';
}

function yearsText(months) {
  const value = Number(months);
  if (!Number.isFinite(value) || value < 0) return '';
  const years = Math.round((value / 12) * 10) / 10;
  return `${years} ${years === 1 ? 'year' : 'years'} of experience`;
}

function buildApplicationSnapshot({ user, profile, job, match, resume, now = new Date() }) {
  const fullName = compactText(profile.full_name, 100);
  const title = compactText(job.title, 180);
  const company = compactText(job.company_name, 180);
  const recipient = compactText(job.hr_email, 254).toLowerCase();
  const fromAddress = compactText(user.connected_email, 254).toLowerCase();
  const skills = Array.isArray(match.matched_skills)
    ? match.matched_skills.map((skill) => compactText(skill, 70)).filter(Boolean).slice(0, 6)
    : [];
  const experience = yearsText(profile.total_experience_months);
  const summary = compactText(profile.summary, 1200);
  const currentTitle = compactText(profile.current_job_title, 180);
  const location = compactText(profile.current_location, 180);
  const phone = compactText(profile.phone, 40);
  const linkedin = compactText(profile.linkedin_url, 500);
  const github = compactText(profile.github_url, 500);

  const opening = `Dear Hiring Team,\n\nI am writing to apply for the ${title} position at ${company}.`;
  const profileLines = [currentTitle ? `My current role is ${currentTitle}.` : '', experience ? `My confirmed profile lists ${experience}.` : ''].filter(Boolean);
  const skillsLine = skills.length ? `Relevant skills from my profile include ${skills.join(', ')}.` : '';
  const summaryLine = summary ? summary : '';
  const contactLines = [phone ? `Phone: ${phone}` : '', location ? `Location: ${location}` : '', linkedin ? `LinkedIn: ${linkedin}` : '', github ? `GitHub: ${github}` : ''].filter(Boolean);
  const text = [
    opening,
    '',
    ...profileLines,
    skillsLine,
    summaryLine,
    '',
    'I have attached the resume I selected for applications. Thank you for your consideration. I would welcome the opportunity to discuss how my background fits the role.',
    '',
    'Regards,',
    fullName,
    ...contactLines,
  ].filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== '')).join('\n');

  const html = `<p>${escapeHtml(opening).replace(/\n/g, '<br>')}</p>${profileLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}${skillsLine ? `<p>${escapeHtml(skillsLine)}</p>` : ''}${summaryLine ? `<p>${escapeHtml(summaryLine).replace(/\n/g, '<br>')}</p>` : ''}<p>I have attached the resume I selected for applications. Thank you for your consideration. I would welcome the opportunity to discuss how my background fits the role.</p><p>Regards,<br>${escapeHtml(fullName)}${contactLines.length ? `<br>${contactLines.map(escapeHtml).join('<br>')}` : ''}</p>`;
  const subject = `Application for ${title} at ${company}`;
  const sourceUrl = compactText(job.source_url, 1000);
  const jobFacts = {
    id: job.id,
    title,
    company_name: company,
    hr_email: recipient,
    email_application_evidence: compactText(job.email_application_evidence, 500),
    source_url: sourceUrl,
    application_deadline: job.application_deadline || null,
    posted_at: job.posted_at || null,
    posted_at_precision: job.posted_at_precision,
  };
  const profileFacts = {
    full_name: fullName,
    current_job_title: currentTitle,
    total_experience_months: profile.total_experience_months,
    skills,
    summary,
    phone,
    location,
    linkedin,
    github,
  };
  return {
    version: 1,
    userId: user.id,
    jobId: job.id,
    resumeId: resume.id,
    to: recipient,
    from: fromAddress,
    subject,
    text,
    html,
    attachmentFilename: safeAttachmentFilename(resume.original_filename),
    attachmentContentType: ({
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      rtf: 'application/rtf',
    })[resume.file_type],
    jobFacts,
    profileFacts,
    matchScore: match.match_score,
    generatedAt: now.toISOString(),
    jobFactsHash: canonicalHash(jobFacts),
    profileFactsHash: canonicalHash(profileFacts),
  };
}

function buildRawGmailMessage(snapshot, attachmentBytes) {
  const boundary = `auto-applier-${crypto.randomBytes(18).toString('hex')}`;
  const alternativeBoundary = `${boundary}-alt`;
  const subject = safeHeader(snapshot.subject);
  const to = safeHeader(snapshot.to);
  const from = safeHeader(snapshot.from);
  if (!to || !from || !subject || !Buffer.isBuffer(attachmentBytes)) throw new Error('Application email snapshot is invalid.');
  const filename = safeAttachmentFilename(snapshot.attachmentFilename);
  const contentType = snapshot.attachmentContentType;
  if (!['application/pdf', 'application/rtf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(contentType)) {
    throw new Error('Application attachment type is invalid.');
  }
  const attachment = attachmentBytes.toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
  const message = [
    `To: ${to}`,
    `From: ${from}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
    '',
    `--${alternativeBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(snapshot.text),
    `--${alternativeBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(snapshot.html),
    `--${alternativeBoundary}--`,
    `--${boundary}`,
    `Content-Type: ${contentType}; name="${filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${filename}"`,
    '',
    attachment,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return base64Url(message);
}

module.exports = { buildApplicationSnapshot, buildRawGmailMessage, canonicalHash, safeAttachmentFilename };
