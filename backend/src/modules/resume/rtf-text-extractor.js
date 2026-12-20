'use strict';

const { ResumeProcessingError } = require('./resume-processing-error');

const SKIPPED_DESTINATIONS = new Set([
  'annotation', 'colortbl', 'datastore', 'filetbl', 'fonttbl', 'footer', 'footerf', 'footerl', 'footerr',
  'header', 'headerf', 'headerl', 'headerr', 'info', 'listoverridetable', 'listtable', 'object', 'pict',
  'revtbl', 'stylesheet', 'xmlnstbl',
]);
const MAX_GROUP_DEPTH = 128;

const CONTROL_SYMBOLS = Object.freeze({
  '~': '\u00a0',
  '_': '\u2011',
  '-': '',
  '\\': '\\',
  '{': '{',
  '}': '}',
});

function decoderFor(codePage) {
  const label = codePage === 65001 ? 'utf-8' : `windows-${codePage}`;
  try {
    return new TextDecoder(label, { fatal: false });
  } catch (error) {
    return new TextDecoder('windows-1252', { fatal: false });
  }
}

function extractRtfText(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    throw new ResumeProcessingError('DOCUMENT_PARSE_FAILED', 'The RTF document is empty or invalid.');
  }

  const content = buffer.subarray(buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0);
  const source = content.toString('latin1');
  const header = source.trimStart();
  if (!header.startsWith('{\\rtf')) {
    throw new ResumeProcessingError('DOCUMENT_PARSE_FAILED', 'The uploaded file is not a valid RTF document.');
  }

  const root = { skip: false, hidden: false, unicodeFallback: 1, fallbackRemaining: 0, groupStart: true, ignorable: false };
  const stack = [root];
  const output = [];
  let codePage = 1252;
  let index = 0;
  let malformed = false;
  let rootStarted = false;
  let rootClosed = false;

  const state = () => stack[stack.length - 1];
  const append = (value) => {
    const current = state();
    if (!current.skip && !current.hidden && current.fallbackRemaining === 0) output.push(value);
  };
  const consumeFallback = () => {
    const current = state();
    if (current.fallbackRemaining > 0) {
      current.fallbackRemaining -= 1;
      return true;
    }
    return false;
  };

  while (index < source.length) {
    const character = source[index];
    if (rootClosed) {
      if (/\s/.test(character)) {
        index += 1;
        continue;
      }
      malformed = true;
      break;
    }
    if (character === '{') {
      if (stack.length >= MAX_GROUP_DEPTH) {
        malformed = true;
        break;
      }
      if (stack.length === 1) {
        if (rootStarted) {
          malformed = true;
          break;
        }
        rootStarted = true;
      }
      stack.push({ ...state(), groupStart: true, ignorable: false });
      index += 1;
      continue;
    }
    if (character === '}') {
      if (stack.length === 1) {
        malformed = true;
        break;
      }
      stack.pop();
      if (stack.length === 1) rootClosed = true;
      index += 1;
      continue;
    }
    if (character !== '\\') {
      index += 1;
      if (character === '\r' || character === '\n') continue;
      if (!consumeFallback()) append(character);
      continue;
    }

    index += 1;
    if (index >= source.length) {
      malformed = true;
      break;
    }
    const symbol = source[index];

    if (symbol === "'") {
      const hex = source.slice(index + 1, index + 3);
      if (!/^[0-9a-f]{2}$/i.test(hex)) {
        malformed = true;
        break;
      }
      const bytes = [Number.parseInt(hex, 16)];
      index += 3;
      while (source[index] === '\\' && source[index + 1] === "'") {
        const nextHex = source.slice(index + 2, index + 4);
        if (!/^[0-9a-f]{2}$/i.test(nextHex)) {
          malformed = true;
          break;
        }
        bytes.push(Number.parseInt(nextHex, 16));
        index += 4;
      }
      if (malformed) break;
      if (!consumeFallback() && !state().skip && !state().hidden) {
        output.push(decoderFor(codePage).decode(Uint8Array.from(bytes)));
      }
      continue;
    }

    if (!/[a-z]/i.test(symbol)) {
      index += 1;
      if (symbol === '*' && state().groupStart) {
        state().ignorable = true;
        continue;
      }
      if (symbol === '\r' || symbol === '\n') continue;
      if (consumeFallback()) continue;
      if (symbol === '\\' || symbol === '{' || symbol === '}') append(symbol);
      else if (symbol in CONTROL_SYMBOLS) append(CONTROL_SYMBOLS[symbol]);
      continue;
    }

    const wordStart = index;
    while (/[a-z]/i.test(source[index] || '')) index += 1;
    const word = source.slice(wordStart, index).toLowerCase();
    let parameter = null;
    if (source[index] === '-') {
      const digitStart = index;
      index += 1;
      while (/\d/.test(source[index] || '')) index += 1;
      if (index > digitStart + 1) parameter = Number(source.slice(digitStart, index));
      else index = digitStart;
    } else if (/\d/.test(source[index] || '')) {
      const digitStart = index;
      while (/\d/.test(source[index] || '')) index += 1;
      parameter = Number(source.slice(digitStart, index));
    }
    if (source[index] === ' ') index += 1;

    const current = state();
    if (current.groupStart) {
      current.groupStart = false;
      if (current.ignorable || SKIPPED_DESTINATIONS.has(word)) current.skip = true;
    }
    if (current.skip) {
      if (word === 'bin' && Number.isSafeInteger(parameter) && parameter >= 0) {
        if (index + parameter > source.length) malformed = true;
        index += parameter;
      }
      continue;
    }

    if (word === 'ansicpg' && Number.isSafeInteger(parameter) && parameter >= 1 && parameter <= 65535) codePage = parameter;
    else if (word === 'uc' && Number.isSafeInteger(parameter) && parameter >= 0 && parameter <= 16) current.unicodeFallback = parameter;
    else if (word === 'u' && Number.isSafeInteger(parameter) && parameter >= -32768 && parameter <= 65535) {
      if (!current.hidden) output.push(String.fromCharCode(parameter < 0 ? parameter + 65536 : parameter));
      current.fallbackRemaining = current.unicodeFallback;
    } else if (word === 'v') current.hidden = parameter !== 0;
    else if (word === 'par' || word === 'line') append('\n');
    else if (word === 'tab') append('\t');
    else if (word === 'emdash') append('\u2014');
    else if (word === 'endash') append('\u2013');
    else if (word === 'bullet') append('\u2022');
    else if (word === 'lquote') append('\u2018');
    else if (word === 'rquote') append('\u2019');
    else if (word === 'ldblquote') append('\u201c');
    else if (word === 'rdblquote') append('\u201d');
    else if (word === 'bin' && Number.isSafeInteger(parameter) && parameter >= 0) {
      if (index + parameter > source.length) malformed = true;
      index += parameter;
    }
  }

  if (stack.length !== 1 || !rootStarted || !rootClosed) malformed = true;
  if (malformed || index > source.length) {
    throw new ResumeProcessingError('DOCUMENT_PARSE_FAILED', 'The RTF document is malformed or incomplete.');
  }

  return output.join('').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim();
}

module.exports = { extractRtfText };
