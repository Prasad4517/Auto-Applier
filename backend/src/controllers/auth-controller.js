'use strict';

const authService = require('../services/auth-service');
const authSettings = require('../config/auth-settings');

function setRefreshCookie(response, token) {
  response.cookie(authSettings.refreshCookieName, token, {
    ...authSettings.refreshCookieOptions,
    maxAge: authSettings.refreshTokenLifetimeMs,
  });
}

function clearRefreshCookie(response) {
  response.clearCookie(authSettings.refreshCookieName, authSettings.refreshCookieOptions);
}

async function signup(request, response, next) {
  try {
    const result = await authService.signup(request.validatedBody);
    return response.status(201).json(result);
  } catch (error) {
    return next(error);
  }
}

async function resendVerification(request, response, next) {
  try {
    const result = await authService.resendVerification(request.validatedBody);
    return response.status(202).json(result);
  } catch (error) {
    return next(error);
  }
}

async function checkVerification(request, response, next) {
  try {
    const result = await authService.checkVerificationToken(request.validatedQuery);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function verifyEmail(request, response, next) {
  try {
    const result = await authService.verifyEmail(request.validatedBody);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function signin(request, response, next) {
  try {
    const result = await authService.signin(request.validatedBody);
    setRefreshCookie(response, result.refreshToken);
    return response.status(200).json({ accessToken: result.accessToken, user: result.user });
  } catch (error) {
    return next(error);
  }
}

async function refresh(request, response, next) {
  try {
    const result = await authService.refresh(request.cookies[authSettings.refreshCookieName]);
    setRefreshCookie(response, result.refreshToken);
    return response.status(200).json({ accessToken: result.accessToken, user: result.user });
  } catch (error) {
    if (error.status === 401) clearRefreshCookie(response);
    return next(error);
  }
}

async function logout(request, response, next) {
  try {
    await authService.logout(request.cookies[authSettings.refreshCookieName]);
    clearRefreshCookie(response);
    return response.status(204).end();
  } catch (error) {
    return next(error);
  }
}

async function forgotPassword(request, response, next) {
  try {
    const result = await authService.forgotPassword(request.validatedBody);
    return response.status(202).json(result);
  } catch (error) {
    return next(error);
  }
}

async function resetPassword(request, response, next) {
  try {
    const result = await authService.resetPassword(request.validatedBody);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function me(request, response, next) {
  try {
    const result = await authService.currentUser(request.auth.user.id);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

module.exports = { signup, resendVerification, checkVerification, verifyEmail, signin, refresh, logout, forgotPassword, resetPassword, me };
