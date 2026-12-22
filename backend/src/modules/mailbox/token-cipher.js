'use strict';

const crypto = require('node:crypto');

class TokenCipherError extends Error {
  constructor() {
    super('Mailbox token encryption or decryption failed.');
    this.name = 'TokenCipherError';
    this.code = 'MAILBOX_TOKEN_CRYPTO_FAILED';
  }
}

function createTokenCipher(settings) {
  function encrypt(value) {
    const keyId = settings.activeEncryptionKeyId;
    const key = settings.encryptionKeys[keyId];
    if (!key || key.length !== 32) throw new TokenCipherError();
    try {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return {
        key_id: keyId,
        iv: iv.toString('base64url'),
        auth_tag: cipher.getAuthTag().toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
      };
    } catch {
      throw new TokenCipherError();
    }
  }

  function decrypt(envelope) {
    const key = settings.encryptionKeys[envelope?.key_id];
    if (!key || key.length !== 32 || !envelope?.iv || !envelope?.auth_tag || !envelope?.ciphertext) {
      throw new TokenCipherError();
    }
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(envelope.auth_tag, 'base64url'));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
      return JSON.parse(plaintext);
    } catch {
      throw new TokenCipherError();
    }
  }

  return Object.freeze({ decrypt, encrypt });
}

module.exports = { TokenCipherError, createTokenCipher };
