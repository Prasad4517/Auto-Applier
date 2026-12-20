'use strict';

const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const AppError = require('../errors/app-error');
const authSettings = require('../config/auth-settings');
const { User, UserSession } = require('../models');

async function requireAuth(request, response, next) {
  try {
    const authorization = request.get('authorization') || '';
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');

    const claims = jwt.verify(match[1], authSettings.accessTokenSecret, {
      algorithms: ['HS256'],
      issuer: authSettings.accessTokenIssuer,
      audience: authSettings.accessTokenAudience,
    });
    if (claims.typ !== 'access' || !claims.sid || !claims.sub) {
      throw new AppError(401, 'INVALID_ACCESS_TOKEN', 'Your session has expired. Sign in again.');
    }

    const session = await UserSession.findOne({
      where: {
        id: claims.sid,
        user_id: claims.sub,
        revoked_at: null,
        expires_at: { [Op.gt]: new Date() },
      },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'status', 'email_verified_at'] }],
    });
    if (!session || !session.user || session.user.status !== 'active' || !session.user.email_verified_at) {
      throw new AppError(401, 'SESSION_INVALID', 'Your session has expired. Sign in again.');
    }

    request.auth = { user: session.user, sessionId: session.id };
    return next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' || error.name === 'NotBeforeError') {
      return next(new AppError(401, 'INVALID_ACCESS_TOKEN', 'Your session has expired. Sign in again.'));
    }
    return next(error);
  }
}

module.exports = requireAuth;
