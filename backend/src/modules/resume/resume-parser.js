'use strict';

const mammoth = require('mammoth');
const { CanvasFactory } = require('pdf-parse/worker');
const { PDFParse } = require('pdf-parse');
const { createWorker } = require('tesseract.js');
const resumeSettings = require('../../config/resume-settings');
const { ResumeProcessingError } = require('./resume-processing-error');
const { extractRtfText } = require('./rtf-text-extractor');

function cleanText(value) {
  return String(value || '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();
}

function enforceTextLimit(value) {
  const text = cleanText(value);
  if (text.length > resumeSettings.maxTextCharacters) {
    throw new ResumeProcessingError('DOCUMENT_TEXT_TOO_LONG', 'This resume contains more text than the parser supports.', false);
  }
  if (text.length < 20) {
    throw new ResumeProcessingError('DOCUMENT_TEXT_EMPTY', 'No readable resume text was found. Try a clearer or text-based copy.', false);
  }
  return text;
}

async function withOcrWorker(callback) {
  const worker = await createWorker(resumeSettings.ocrLanguage, 1, {
    logger: () => {},
    cacheMethod: 'none',
    ...(resumeSettings.ocrLanguagePath ? { langPath: resumeSettings.ocrLanguagePath } : {}),
  });
  try {
    return await callback(worker);
  } finally {
    await worker.terminate().catch(() => {});
  }
}

async function parsePdf(buffer) {
  const parser = new PDFParse({ data: buffer, CanvasFactory });
  try {
    const info = await parser.getInfo({ parsePageInfo: true });
    if (info.total > resumeSettings.maxPdfPages) {
      throw new ResumeProcessingError('PDF_PAGE_LIMIT_EXCEEDED', `Resume PDFs are limited to ${resumeSettings.maxPdfPages} pages.`, false);
    }
    for (const page of info.pages || []) {
      if (page.width > 2000 || page.height > 2000 || page.width * page.height > 2000000) {
        throw new ResumeProcessingError('PDF_PAGE_DIMENSIONS_UNSAFE', 'A PDF page is larger than the supported OCR dimensions.', false);
      }
    }

    const result = await parser.getText({ itemJoiner: ' ' });
    const pageTexts = result.pages.map((page) => page.text || '');
    const pagesToOcr = pageTexts
      .map((text, index) => (text.replace(/\s/g, '').length < 40 ? index + 1 : null))
      .filter(Boolean);
    if (pagesToOcr.length > 0) {
      const ocrPages = await withOcrWorker(async (worker) => {
        const extracted = [];
        for (const pageNumber of pagesToOcr) {
          const screenshot = await parser.getScreenshot({
            partial: [pageNumber],
            desiredWidth: 1400,
            imageBuffer: true,
            imageDataUrl: false,
          });
          const image = screenshot.pages[0]?.data;
          if (!image) continue;
          const { data } = await worker.recognize(Buffer.from(image));
          extracted.push({ pageNumber, text: data.text || '' });
        }
        return extracted;
      });
      for (const page of ocrPages) pageTexts[page.pageNumber - 1] = page.text;
    }
    return enforceTextLimit(pageTexts.join('\n\n'));
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function parseResume(buffer, extension) {
  try {
    if (extension === 'docx') {
      const result = await mammoth.extractRawText({ buffer });
      return enforceTextLimit(result.value);
    }
    if (extension === 'pdf') return await parsePdf(buffer);
    if (extension === 'rtf') return enforceTextLimit(extractRtfText(buffer));
    throw new ResumeProcessingError('DOCUMENT_FORMAT_UNSUPPORTED', 'This resume format is not supported.', false);
  } catch (error) {
    if (error instanceof ResumeProcessingError) throw error;
    throw new ResumeProcessingError('DOCUMENT_PARSE_FAILED', 'The resume could not be read. Try exporting it as a new PDF, DOCX, or RTF file.', false);
  }
}

module.exports = { parseResume };
