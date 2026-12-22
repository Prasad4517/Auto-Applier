'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Op, Transaction } = require('sequelize');
const { User, AuthToken, UserSession, sequelize } = require('../models');
const authSettings = require('../config/auth-settings');
const AppError = require('../errors/app-error');
const emailService = require('./email-service');
const { EmailDeliveryError } = emailService;

const BCRYPT_ROUNDS = 12;
const TOKEN_TYPES = Object.freeze({ verification: 'email_verification', reset: 'password_reset' });
const GENERIC_EMAIL_RESPONSE = 'If the account is eligible, an email will arrive shortly.';

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function newRawToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function safeUser(user) {
  return { id: user.id, name: user.name, email: user.email, emailVerified: Boolean(user.email_verified_at) };
}

function createAccessToken(user, sessionId) {
  return jwt.sign(
    { typ: 'access', sid: sessionId },
    authSettings.accessTokenSecret,
    {
      algorithm: 'HS256',
      subject: user.id,
      issuer: authSettings.accessTokenIssuer,
      audience: authSettings.accessTokenAudience,
      expiresIn: authSettings.accessTokenLifetime,
    },
  );
}

function createRefreshToken() {
  return crypto.randomBytes(64).toString('base64url');
}

function raiseEmailDeliveryError() {
  throw new AppError(503, 'EMAIL_UNAVAILABLE', 'Email delivery is temporarily unavailable. Try again shortly.');
}

function maskEmailAddress(value) {
  const [localPart, domain] = String(value || '').split('@');
  if (!localPart || !domain) return 'unknown';
  return `${localPart[0]}***${localPart.length > 1 ? localPart.at(-1) : ''}@${domain}`;
}

async function sendVerification(user, rawToken) {
  try {
    const delivery = await emailService.sendVerificationEmail(user, rawToken);
    const smtpResponse = typeof delivery?.smtpResponse === 'string'
      ? delivery.smtpResponse.replace(/[\r\n\t]/g, ' ').slice(0, 200)
      : 'not provided';
    console.info('[mail] Verification email accepted by SMTP.', {
      recipient: maskEmailAddress(user.email),
      messageId: typeof delivery?.messageId === 'string' ? delivery.messageId.slice(0, 200) : 'not provided',
      smtpResponse,
      acceptedCount: Number.isSafeInteger(delivery?.acceptedCount) ? delivery.acceptedCount : 'not provided',
      rejectedCount: Number.isSafeInteger(delivery?.rejectedCount) ? delivery.rejectedCount : 'not provided',
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) raiseEmailDeliveryError();
    throw error;
  }
}

async function sendReset(user, rawToken) {
  try {
    await emailService.sendPasswordResetEmail(user, rawToken);
  } catch (error) {
    if (error instanceof EmailDeliveryError) raiseEmailDeliveryError();
    throw error;
  }
}

async function createEmailToken(user, tokenType, lifetimeMs) {
  const rawToken = newRawToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  await sequelize.transaction(async (transaction) => {
    await AuthToken.update({ used_at: now }, {
      where: { user_id: user.id, token_type: tokenType, used_at: null },
      transaction,
    });
    await AuthToken.create({
      user_id: user.id,
      token_type: tokenType,
      token_hash: tokenHash,
      expires_at: new Date(now.getTime() + lifetimeMs),
    }, { transaction });
  });
  return { rawToken, tokenHash };
}

async function signup({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  let user;
  let rawToken;
  let tokenHash;
  try {
    const created = await sequelize.transaction(async (transaction) => {
      const registeredUser = await User.create({
        name,
        email,
        password_hash: passwordHash,
        status: 'active',
      }, { transaction });
      const verificationToken = newRawToken();
      const verificationHash = hashToken(verificationToken);
      await AuthToken.create({
        user_id: registeredUser.id,
        token_type: TOKEN_TYPES.verification,
        token_hash: verificationHash,
        expires_at: new Date(Date.now() + authSettings.emailVerificationLifetimeMs),
      }, { transaction });
      return { user: registeredUser, rawToken: verificationToken, tokenHash: verificationHash };
    });
    user = created.user;
    rawToken = created.rawToken;
    tokenHash = created.tokenHash;
  } catch (error) {
    if (error.name === 'SequelizeUniqueConstraintError') {
      throw new AppError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.');
    }
    throw error;
  }

  let verificationEmailStatus = 'accepted';
  try {
    await sendVerification(user, rawToken);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'EMAIL_UNAVAILABLE') throw error;
    verificationEmailStatus = 'unavailable';
  }

  return {
    accountCreated: true,
    verificationEmailStatus,
    message: verificationEmailStatus === 'accepted'
      ? 'Account created. Check your email for a verification link.'
      : 'Account created, but the verification email could not be sent. Try sending another link later.',
  };
}

async function resendVerification({ email }) {
  const user = await User.findOne({ where: { email } });
  let verificationEmailStatus = 'not_attempted';
  if (user && user.status === 'active' && !user.email_verified_at) {
    const token = await createEmailToken(user, TOKEN_TYPES.verification, authSettings.emailVerificationLifetimeMs);
    try {
      await sendVerification(user, token.rawToken);
      verificationEmailStatus = 'accepted';
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'EMAIL_UNAVAILABLE') throw error;
      verificationEmailStatus = 'unavailable';
    }
  }
  const response = { message: GENERIC_EMAIL_RESPONSE };
  if (authSettings.nodeEnvironment === 'development') response.verificationEmailStatus = verificationEmailStatus;
  return response;
}

async function checkVerificationToken({ token }) {
  const authToken = await AuthToken.findOne({
    where: {
      token_hash: hashToken(token),
      token_type: TOKEN_TYPES.verification,
      used_at: null,
      expires_at: { [Op.gt]: new Date() },
    },
    include: [{ model: User, as: 'user', attributes: ['id', 'status', 'email_verified_at'] }],
  });
  if (!authToken || !authToken.user || authToken.user.status !== 'active' || authToken.user.email_verified_at) {
    throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'This verification link is invalid or has expired.');
  }
  return { valid: true };
}

async function verifyEmail({ token }) {
  const now = new Date();
  const tokenHash = hashToken(token);
  const result = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
    const authToken = await AuthToken.findOne({
      where: { token_hash: tokenHash, token_type: TOKEN_TYPES.verification },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!authToken || authToken.used_at || authToken.expires_at <= now) return false;
    const user = await User.findByPk(authToken.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.status !== 'active') return false;

    await user.update({ email_verified_at: user.email_verified_at || now }, { transaction });
    await AuthToken.update({ used_at: now }, {
      where: { user_id: user.id, token_type: TOKEN_TYPES.verification, used_at: null },
      transaction,
    });
    return true;
  });
  if (!result) throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'This verification link is invalid or has expired.');
  return { message: 'Email verified. You can now sign in.' };
}

async function signin({ email, password }) {
  const credentialUser = await User.findOne({
    where: { email },
    attributes: ['id', 'password_hash'],
  });
  if (!credentialUser) {
    await bcrypt.hash(password, BCRYPT_ROUNDS);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }
  const matches = await bcrypt.compare(password, credentialUser.password_hash);
  if (!matches) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');

  const user = await User.findByPk(credentialUser.id, {
    attributes: ['id', 'name', 'email', 'status', 'email_verified_at'],
  });
  if (!user) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_UNAVAILABLE', 'This account is not available.');
  if (!user.email_verified_at) throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before signing in.');

  const refreshToken = createRefreshToken();
  const now = new Date();
  const session = await sequelize.transaction(async (transaction) => UserSession.create({
    user_id: user.id,
    family_id: crypto.randomUUID(),
    refresh_token_hash: hashToken(refreshToken),
    expires_at: new Date(now.getTime() + authSettings.refreshTokenLifetimeMs),
    last_used_at: now,
  }, { transaction }));

  return {
    accessToken: createAccessToken(user, session.id),
    refreshToken,
    user: safeUser(user),
  };
}

async function refresh(refreshToken) {
  if (!refreshToken) throw new AppError(401, 'REFRESH_TOKEN_REQUIRED', 'Sign in to continue.');
  const tokenHash = hashToken(refreshToken);
  const now = new Date();

  const outcome = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
    const oldSession = await UserSession.findOne({
      where: { refresh_token_hash: tokenHash },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!oldSession) return { invalid: true };
    if (oldSession.revoked_at) {
      await UserSession.update({ revoked_at: now }, {
        where: { family_id: oldSession.family_id, revoked_at: null },
        transaction,
      });
      return { replay: true };
    }
    if (oldSession.expires_at <= now) {
      await oldSession.update({ revoked_at: now }, { transaction });
      return { invalid: true };
    }

    const user = await User.findByPk(oldSession.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.status !== 'active' || !user.email_verified_at) {
      await UserSession.update({ revoked_at: now }, {
        where: { user_id: oldSession.user_id, revoked_at: null },
        transaction,
      });
      return { invalid: true };
    }

    const nextRefreshToken = createRefreshToken();
    const nextSession = await UserSession.create({
      user_id: user.id,
      family_id: oldSession.family_id,
      refresh_token_hash: hashToken(nextRefreshToken),
      expires_at: new Date(now.getTime() + authSettings.refreshTokenLifetimeMs),
      last_used_at: now,
    }, { transaction });
    await oldSession.update({ revoked_at: now, last_used_at: now }, { transaction });
    return { user, session: nextSession, refreshToken: nextRefreshToken };
  });

  if (outcome.replay) throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Session security check failed. Sign in again.');
  if (outcome.invalid) throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Your session has expired. Sign in again.');
  return {
    accessToken: createAccessToken(outcome.user, outcome.session.id),
    refreshToken: outcome.refreshToken,
    user: safeUser(outcome.user),
  };
}

async function logout(refreshToken) {
  if (!refreshToken) return;
  const session = await UserSession.findOne({ where: { refresh_token_hash: hashToken(refreshToken) } });
  if (session) {
    await UserSession.update({ revoked_at: new Date() }, {
      where: { family_id: session.family_id, revoked_at: null },
    });
  }
}

async function forgotPassword({ email }) {
  const user = await User.findOne({ where: { email, status: 'active' } });
  if (user && user.email_verified_at) {
    const token = await createEmailToken(user, TOKEN_TYPES.reset, authSettings.passwordResetLifetimeMs);
    try {
      await sendReset(user, token.rawToken);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'EMAIL_UNAVAILABLE') throw error;
    }
  }
  return { message: GENERIC_EMAIL_RESPONSE };
}

async function resetPassword({ token, password }) {
  const now = new Date();
  const tokenHash = hashToken(token);
  const updated = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
    const authToken = await AuthToken.findOne({
      where: { token_hash: tokenHash, token_type: TOKEN_TYPES.reset },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!authToken || authToken.used_at || authToken.expires_at <= now) return false;

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await User.findByPk(authToken.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.status !== 'active') return false;
    await user.update({ password_hash: passwordHash }, { transaction });
    await AuthToken.update({ used_at: now }, {
      where: { user_id: user.id, token_type: TOKEN_TYPES.reset, used_at: null },
      transaction,
    });
    await UserSession.update({ revoked_at: now }, {
      where: { user_id: user.id, revoked_at: null },
      transaction,
    });
    return true;
  });
  if (!updated) throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'This reset link is invalid or has expired.');
  return { message: 'Password updated. Sign in with your new password.' };
}

async function currentUser(userId) {
  const user = await User.findByPk(userId);
  if (!user || user.status !== 'active' || !user.email_verified_at) {
    throw new AppError(401, 'SESSION_INVALID', 'Your session has expired. Sign in again.');
  }
  return { user: safeUser(user) };
}

module.exports = { signup, resendVerification, checkVerificationToken, verifyEmail, signin, refresh, logout, forgotPassword, resetPassword, currentUser };
