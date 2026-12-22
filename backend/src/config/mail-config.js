'use strict';

const nodemailer = require('nodemailer');
const mailSettings = require('./mail-settings');

function createSmtpTransport(settings = mailSettings, client = nodemailer) {
  return client.createTransport({
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpSecure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    auth: {
      user: settings.smtpUser,
      pass: settings.smtpAppPassword,
    },
  });
}

module.exports = { createSmtpTransport };
