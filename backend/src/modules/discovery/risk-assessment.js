'use strict';

const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com',
  'live.com', 'rediffmail.com', 'icloud.com', 'aol.com', 'proton.me', 'protonmail.com',
]);
const GENERIC_MAILBOX_NAMES = new Set(['admin', 'contact', 'hello', 'info', 'jobs', 'noreply', 'no-reply', 'office', 'support', 'team']);
const ATS_HOSTS = ['greenhouse.io', 'lever.co', 'ashbyhq.com', 'myworkdayjobs.com', 'workable.com'];
const EMAIL_PATTERN = /^[^\s@]+@([^\s@]+)$/;

function isNegatedFeeMention(sentence) {
  const text = String(sentence || '');
  if (/\b(?:not required|not expected|no need|without needing|no obligation)\b.{0,45}\b(?:pay|paid|paying|deposit|transfer)\b/i.test(text)
    || /\b(?:do not|don't|does not|doesn't|never|without)\b.{0,35}\b(?:pay|deposit|transfer)\b/i.test(text)) return true;
  const feePosition = text.search(/\b(?:fees?|charges?|payments?|deposit)\b/i);
  if (feePosition < 0) return false;
  const preceding = text.slice(Math.max(0, feePosition - 50), feePosition);
  const following = text.slice(feePosition).slice(0, 55);
  return /\b(?:no|without|never|not|don't|doesn't|do not|does not)\b(?:\W+\w+){0,4}\s*$/i.test(preceding)
    || /\b(?:is|are|will be)?\s*(?:not|never)\s+(?:required|charged|requested|needed|applicable)\b/i.test(following)
    || /\b(?:waived|free|no cost)\b/i.test(following);
}

function hasRecruitmentFeeRequest(description) {
  const text = String(description || '')
    .replace(/\brs\.(?=\s*\d)/gi, 'rs')
    .replace(/(\d)\.(?=\d)/g, '$1,');
  const clauses = text.split(/[\n.!?;]+|\b(?:but|however|although)\b/i);
  return clauses.some((clause) => {
    const text = clause.trim();
    if (!text || isNegatedFeeMention(text)) return false;

    const namedRecruitmentFee = /\b(?:registration|application|recruitment|interview|processing|security|training|placement|selection)\s+(?:fees?|charges?|payments?)\b|\bpay(?:s|ing)?\s+(?:a\s+)?(?:fees?|charges?|deposit)\b/i.test(text);
    if (namedRecruitmentFee) return true;

    const hasAmount = /\b(?:(?:rs\.?|inr|₹)\s*)?\d[\d,]*(?:\.\d{1,2})?\s*(?:rs\.?|inr|rupees?)?\b/i.test(text);
    const hasPaymentAction = /\b(?:pay|pays|paid|paying|payment|payments|deposit|deposits|depositing|transfer|transfers|submit|submits|send|sends|charged)\b/i.test(text);
    const hasRecruitmentContext = /\b(?:before|during|for|to confirm|confirmation|registration|application|recruitment|interview|job|selection|training|placement|joining)\b/i.test(text);
    return hasAmount && hasPaymentAction && hasRecruitmentContext;
  });
}

function isAtsHost(hostname) {
  return ATS_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

function assessJobRisk({ description = '', hrEmail = null, sourceUrl = null, sourceType = null } = {}) {
  const flags = [];
  if (hasRecruitmentFeeRequest(description)) flags.push('RECRUITMENT_FEE_REQUEST');

  const match = EMAIL_PATTERN.exec(String(hrEmail || '').trim().toLowerCase());
  if (match) {
    const domain = match[1].toLowerCase();
    const mailbox = String(hrEmail).split('@')[0].toLowerCase().replace(/[._+-]/g, '');
    if (FREE_MAIL_DOMAINS.has(domain)) flags.push('FREE_MAIL_RECIPIENT');
    if (GENERIC_MAILBOX_NAMES.has(mailbox)) flags.push('GENERIC_MAILBOX');
    try {
      const sourceHost = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (sourceType !== 'ats' && !isAtsHost(sourceHost) && sourceHost !== domain && !sourceHost.endsWith(`.${domain}`) && !domain.endsWith(`.${sourceHost}`)) {
        flags.push('EMAIL_SOURCE_DOMAIN_MISMATCH');
      }
    } catch {
      if (sourceUrl) flags.push('SOURCE_HOST_UNAVAILABLE');
    }
  }

  const text = String(description || '');
  if (/\bwhats?app\b|wa\.me\//i.test(text) && (!match || !/\b(?:email|send|mail)\b/i.test(text))) {
    flags.push('WHATSAPP_CONTACT_ONLY');
  }

  const uniqueFlags = [...new Set(flags)];
  const status = uniqueFlags.includes('RECRUITMENT_FEE_REQUEST')
    ? 'blocked'
    : uniqueFlags.length > 0
      ? 'review_required'
      : 'clear';
  return { risk_status: status, risk_flags: uniqueFlags };
}

module.exports = { assessJobRisk, hasRecruitmentFeeRequest };
