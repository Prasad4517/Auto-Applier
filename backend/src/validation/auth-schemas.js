'use strict';

const { z } = require('zod');

const email = z.string()
  .trim()
  .email('Enter a valid email address.')
  .max(254, 'Email address is too long.')
  .transform((value) => value.toLowerCase());

const newPassword = z.string()
  .min(12, 'Use at least 12 characters.')
  .max(72, 'Password is too long.')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be no more than 72 UTF-8 bytes.');

const token = z.string().trim().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/);

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(100, 'Name is too long.'),
  email,
  password: newPassword,
});

const signinSchema = z.object({
  email,
  password: z.string()
    .min(1, 'Enter your password.')
    .max(128)
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be no more than 72 UTF-8 bytes.'),
});

const emailSchema = z.object({ email });
const tokenSchema = z.object({ token });
const resetPasswordSchema = z.object({ token, password: newPassword });

module.exports = {
  signupSchema,
  signinSchema,
  emailSchema,
  tokenSchema,
  resetPasswordSchema,
};
