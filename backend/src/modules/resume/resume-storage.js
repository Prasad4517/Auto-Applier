'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const yauzl = require('yauzl');
const AppError = require('../../errors/app-error');
const resumeSettings = require('../../config/resume-settings');

const MIME_BY_EXTENSION = {
  pdf: ['application/pdf', 'application/x-pdf'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  rtf: ['application/rtf', 'text/rtf', 'application/x-rtf', 'text/richtext'],
};
const EXTENSIONS = new Set(Object.keys(MIME_BY_EXTENSION));

function safeOriginalFilename(value) {
  const leaf = String(value || 'resume').split(/[\\/]/).pop();
  const normalized = leaf.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return [...(normalized || 'resume')].slice(0, 255).join('');
}

function extensionOf(filename) {
  return path.extname(filename).slice(1).toLocaleLowerCase('en');
}

async function validateDocxPackage(buffer) {
  const zip = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, {
      lazyEntries: true,
      validateEntrySizes: true,
      strictFileNames: true,
      autoClose: true,
    }, (error, zipFile) => (error ? reject(error) : resolve(zipFile)));
  });

  await new Promise((resolve, reject) => {
    let entryCount = 0;
    let expandedBytes = 0;
    let hasContentTypes = false;
    let hasDocument = false;
    let ended = false;
    const fail = (error) => {
      if (ended) return;
      ended = true;
      zip.close();
      reject(error);
    };
    zip.on('error', fail);
    zip.on('entry', (entry) => {
      if (ended) return;
      entryCount += 1;
      const name = entry.fileName;
      const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
      const ratio = entry.compressedSize === 0 ? Infinity : entry.uncompressedSize / entry.compressedSize;
      if (entryCount > 500 || expandedBytes > resumeSettings.maxDocxExpandedBytes
        || name.startsWith('/') || name.includes('..') || name.includes('\\')
        || /^[a-z]:/i.test(name)
        || (entry.generalPurposeBitFlag & 0x1) !== 0 || mode === 0xa000
        || (entry.uncompressedSize > 1024 * 1024 && ratio > 100)) {
        return fail(new AppError(400, 'INVALID_RESUME_FILE', 'This DOCX file has an unsafe or unsupported archive structure.'));
      }
      if (name === '[Content_Types].xml') hasContentTypes = true;
      if (name === 'word/document.xml') hasDocument = true;
      zip.openReadStream(entry, (streamError, stream) => {
        if (streamError) return fail(streamError);
        stream.on('data', (chunk) => {
          expandedBytes += chunk.length;
          if (expandedBytes > resumeSettings.maxDocxExpandedBytes) {
            stream.destroy(new AppError(400, 'INVALID_RESUME_FILE', 'This DOCX file expands beyond the supported size.'));
          }
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (!ended) zip.readEntry();
        });
      });
    });
    zip.on('end', () => {
      if (ended) return;
      ended = true;
      if (!hasContentTypes || !hasDocument) {
        reject(new AppError(400, 'INVALID_RESUME_FILE', 'This file is not a valid DOCX document.'));
      } else {
        resolve();
      }
    });
    zip.readEntry();
  });
}

async function validateResumeFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new AppError(400, 'RESUME_FILE_REQUIRED', 'Choose a resume file to upload.');
  }
  if (file.buffer.length > resumeSettings.maxFileBytes) {
    throw new AppError(413, 'RESUME_FILE_TOO_LARGE', 'Resume files must be 10 MB or smaller.');
  }

  const filename = safeOriginalFilename(file.originalname);
  const extension = extensionOf(filename);
  if (!EXTENSIONS.has(extension)) {
    throw new AppError(415, 'RESUME_FILE_TYPE_UNSUPPORTED', 'Upload a PDF, DOCX, or RTF resume.');
  }
  const mimeType = String(file.mimetype || '').toLocaleLowerCase('en');
  if (mimeType && mimeType !== 'application/octet-stream' && !MIME_BY_EXTENSION[extension].includes(mimeType)) {
    throw new AppError(415, 'RESUME_MIME_TYPE_MISMATCH', 'The file content type does not match its extension.');
  }

  const bytes = file.buffer;
  if (extension === 'pdf' && bytes.subarray(0, Math.min(bytes.length, 1024)).indexOf(Buffer.from('%PDF-')) < 0) {
    throw new AppError(415, 'RESUME_FILE_SIGNATURE_INVALID', 'The uploaded file is not a valid PDF.');
  }
  if (extension === 'docx') {
    if (!(bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      throw new AppError(415, 'RESUME_FILE_SIGNATURE_INVALID', 'The uploaded file is not a valid DOCX document.');
    }
    await validateDocxPackage(bytes);
  }
  if (extension === 'rtf') {
    const headerBytes = bytes.subarray(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0, Math.min(bytes.length, 256));
    const header = headerBytes.toString('latin1').trimStart();
    if (!header.startsWith('{\\rtf')) {
      throw new AppError(415, 'RESUME_FILE_SIGNATURE_INVALID', 'The uploaded file is not a valid RTF document.');
    }
  }

  return { originalFilename: filename, extension, fileType: extension };
}

function storageKey(userId, resumeId, extension) {
  return `${userId}/${resumeId}.${extension}`;
}

function resolveStoragePath(key) {
  if (typeof key !== 'string' || key.includes('\\') || path.isAbsolute(key)) {
    throw new Error('Invalid private resume storage key.');
  }
  const root = path.resolve(resumeSettings.storageDirectory);
  const resolved = path.resolve(root, key);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('Invalid private resume storage key.');
  return resolved;
}

async function storeOriginal(userId, resumeId, extension, buffer) {
  const key = storageKey(userId, resumeId, extension);
  const destination = resolveStoragePath(key);
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await fs.writeFile(destination, buffer, { flag: 'wx', mode: 0o600 });
  return key;
}

async function removeOriginal(key) {
  try {
    await fs.unlink(resolveStoragePath(key));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  removeOriginal,
  resolveStoragePath,
  safeOriginalFilename,
  storeOriginal,
  validateResumeFile,
};
