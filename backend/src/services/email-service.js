'use strict';

const crypto = require('node:crypto');
const { Resend } = require('resend');
const authSettings = require('../config/auth-settings');

class EmailDeliveryError extends Error {
  constructor() {
    super('Transactional email could not be delivered.');
    this.name = 'EmailDeliveryError';
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createLink(pathname, token) {
  const link = new URL(pathname, `${authSettings.frontendUrl}/`);
  link.searchParams.set('token', token);
  return link.toString();
}

async function send({ to, subject, html, text, idempotencyScope }) {
  if (!authSettings.resendApiKey || !authSettings.emailFrom) {
    const error = new EmailDeliveryError();
    error.configurationMissing = true;
    throw error;
  }

  const client = new Resend(authSettings.resendApiKey);
  const idempotencyKey = crypto.createHash('sha256').update(idempotencyScope).digest('hex');
  const { error } = await client.emails.send({
    from: authSettings.emailFrom,
    to: [to],
    subject,
    html,
    text,
  }, { idempotencyKey });

  if (error) throw new EmailDeliveryError();
}

async function sendVerificationEmail(user, rawToken, tokenHash) {
  const link = createLink('/verify-email', rawToken);
  const name = escapeHtml(user.name);
  await send({
    to: user.email,
    subject: 'Verify your Auto-Applier email',
    text: `Hi ${user.name}, verify your email with this link: ${link}\n\nThis link expires in 30 minutes.`,
    html: `<p>Hi ${name},</p><p>Confirm your email address to finish setting up Auto-Applier.</p><p><a href="${escapeHtml(link)}">Verify email</a></p><p>This link expires in 30 minutes. If you did not create this account, you can ignore this message.</p>`,
    idempotencyScope: `email-verification:${tokenHash}`,
  });
}

async function sendPasswordResetEmail(user, rawToken, tokenHash) {
  const link = createLink('/reset-password', rawToken);
  const name = escapeHtml(user.name);
  await send({
    to: user.email,
    subject: 'Reset your Auto-Applier password',
    text: `Hi ${user.name}, reset your password with this link: ${link}\n\nThis link expires in 30 minutes. If you did not request a reset, ignore this message.`,
    html: `<p>Hi ${name},</p><p>Use the link below to set a new password.</p><p><a href="${escapeHtml(link)}">Reset password</a></p><p>This link expires in 30 minutes. If you did not request a reset, you can ignore this message.</p>`,
    idempotencyScope: `password-reset:${tokenHash}`,
  });
}

function plainList(value) {
  if (!Array.isArray(value)) return '';
  return value.map((item) => typeof item === 'string' || typeof item === 'number' ? String(item) : item?.name || item?.skill || item?.degree || item?.title || '')
    .filter(Boolean)
    .slice(0, 20)
    .join(', ');
}

async function sendDiscoveryNotification(user, notification, opportunity) {
  const isWalkin = notification.type === 'walkin_drive';
  const title = isWalkin ? opportunity.job_title : opportunity.title;
  const company = opportunity.company_name;
  const sourceUrl = opportunity.source_url;
  const location = [opportunity.city, opportunity.state, opportunity.country].filter(Boolean).join(', ') || 'Not listed';
  const items = isWalkin
    ? [
      ['Drive date', opportunity.drive_date || 'Unverified'],
      ['Reporting time', [opportunity.reporting_start_time, opportunity.reporting_end_time].filter(Boolean).join('–') || 'Not listed'],
      ['Venue', opportunity.venue_address || location],
      ['Education', plainList(opportunity.education) || 'Not listed'],
      ['Passing years', plainList(opportunity.passing_years) || 'Not listed'],
      ['Experience', opportunity.experience_min_months === null && opportunity.experience_max_months === null
        ? 'Not listed'
        : `${opportunity.experience_min_months ?? 0}–${opportunity.experience_max_months ?? 'unspecified'} months${opportunity.experience_max_is_strict ? ' (strict maximum)' : ''}`],
      ['Skills', plainList(opportunity.required_skills) || 'Not listed'],
      ['Preferred skills', plainList(opportunity.preferred_skills) || 'Not listed'],
      ['Role details', plainList(opportunity.responsibilities) || 'Not listed'],
      ['Documents to carry', plainList(opportunity.documents_required) || 'Not listed'],
      ['Interview rounds', plainList(opportunity.interview_rounds) || 'Not listed'],
      ['Registration', opportunity.registration_url || 'Not listed'],
      ['Registration deadline', opportunity.registration_deadline || 'Not listed'],
      ['Contact email', opportunity.contact_email || 'Not listed'],
      ['Verification', opportunity.verification_status === 'verified_from_source' ? 'Date and venue found on source page' : 'Details need manual verification'],
    ]
    : [
      ['Location', location],
      ['Employment type', opportunity.employment_type || 'Not listed'],
      ['Work mode', opportunity.work_mode || 'Not listed'],
      ['Salary', opportunity.salary_text || 'Not listed'],
      ['Experience', opportunity.experience_min_months === null && opportunity.experience_max_months === null
        ? 'Not listed'
        : `${opportunity.experience_min_months ?? 0}–${opportunity.experience_max_months ?? 'unspecified'} months`],
      ['Education', plainList(opportunity.requirements?.education) || 'Not listed'],
      ['Required skills', plainList(opportunity.required_skills) || 'Not listed'],
      ['Preferred skills', plainList(opportunity.preferred_skills) || 'Not listed'],
      ['Role details', plainList(opportunity.responsibilities) || 'Not listed'],
      ['Application deadline', opportunity.application_deadline || 'Not listed'],
      ['Application email', opportunity.hr_email],
    ];
  const link = new URL(isWalkin ? '/walk-in-drives' : '/jobs', `${authSettings.frontendUrl}/`).toString();
  const rows = items.map(([label, value]) => `<tr><th align="left" style="padding:8px 12px;border-bottom:1px solid #e7ece7">${escapeHtml(label)}</th><td style="padding:8px 12px;border-bottom:1px solid #e7ece7">${escapeHtml(value)}</td></tr>`).join('');
  await send({
    to: user.email,
    subject: `${isWalkin ? 'Walk-in drive' : 'Job match'}: ${title} at ${company}`.slice(0, 255),
    text: `${title} at ${company}\n${items.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nSource: ${sourceUrl}\nView in Auto-Applier: ${link}`,
    html: `<p>Hi ${escapeHtml(user.name)},</p><p>Auto-Applier found an opportunity that matches your confirmed profile.</p><h2>${escapeHtml(title)}</h2><p>${escapeHtml(company)}</p><table style="border-collapse:collapse;width:100%">${rows}</table><p><a href="${escapeHtml(sourceUrl)}">Open original source</a> · <a href="${escapeHtml(link)}">View in Auto-Applier</a></p><p>Please verify the details with the original source before acting on the opportunity.</p>`,
    idempotencyScope: `discovery-notification:${notification.dedupe_key}`,
  });
}

module.exports = { EmailDeliveryError, sendDiscoveryNotification, sendVerificationEmail, sendPasswordResetEmail };
