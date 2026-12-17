export const maximumDocumentBytes = 25 * 1024 * 1024;
export const maximumProcessingAttempts = 3;

export interface DocumentUploadDetails {
  filename: string;
  contentType: 'text/plain';
}

export interface DocumentAnalysis {
  characterCount: number;
  wordCount: number;
  preview: string;
  searchableText: string;
}

export function validateDocumentUpload(
  filename: string,
  contentType: string,
  sizeBytes: number
): DocumentUploadDetails {
  const normalizedType = contentType.split(';', 1)[0]?.trim().toLowerCase();
  const safeFilename = filename.trim();

  if (normalizedType !== 'text/plain') {
    throw new Error('Only text/plain documents are supported.');
  }
  if (!safeFilename || safeFilename.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(safeFilename)) {
    throw new Error('A safe document filename is required.');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new Error('Document file must not be empty.');
  }
  if (sizeBytes > maximumDocumentBytes) {
    throw new Error('Document file must be 25 MB or smaller.');
  }

  return { filename: safeFilename, contentType: 'text/plain' };
}

export function analyzePlainText(input: string | Uint8Array): DocumentAnalysis {
  let decoded: string;
  try {
    decoded = typeof input === 'string'
      ? input
      : new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    throw new Error('Document content must be valid UTF-8.');
  }
  if (decoded.includes('\u0000')) {
    throw new Error('Document content must not contain null bytes.');
  }

  const searchableText = decoded.replace(/\s+/gu, ' ').trim();
  const words = searchableText ? searchableText.split(' ') : [];

  return {
    characterCount: Array.from(searchableText).length,
    wordCount: words.length,
    preview: Array.from(searchableText).slice(0, 240).join(''),
    searchableText
  };
}

export function isRetryableAttempt(attempt: number): boolean {
  return Number.isSafeInteger(attempt) && attempt < maximumProcessingAttempts;
}
