'use strict';

const emailService = require('../src/services/email-service');

async function main() {
  if (!emailService.isConfigured()) {
    console.error('SMTP is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in backend/.env.');
    process.exitCode = 1;
    return;
  }

  try {
    await emailService.verifyConnection();
    console.info('SMTP connection successful.');
  } catch {
    console.error('SMTP connection failed. Check the Gmail account, App Password, and network connection.');
    process.exitCode = 1;
  }
}

main();
