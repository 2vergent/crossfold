import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  analyzePlainText,
  isRetryableAttempt,
  validateDocumentUpload
} from '../src/modules/document-processing/document-core.js';

test('document upload validation accepts bounded plain text and normalizes a safe filename', () => {
  assert.deepEqual(validateDocumentUpload('quarterly notes.txt', 'text/plain', 18), {
    filename: 'quarterly notes.txt',
    contentType: 'text/plain'
  });
});

test('document upload validation rejects unsupported, empty, oversized, and unsafe uploads', () => {
  assert.throws(() => validateDocumentUpload('notes.pdf', 'application/pdf', 10), /text\/plain/);
  assert.throws(() => validateDocumentUpload('../notes.txt', 'text/plain', 10), /filename/);
  assert.throws(() => validateDocumentUpload('notes.txt', 'text/plain', 0), /empty/);
  assert.throws(() => validateDocumentUpload('notes.txt', 'text/plain', 26 * 1024 * 1024), /25 MB/);
});

test('plain text analysis uses deterministic word, character, and preview rules', () => {
  assert.deepEqual(analyzePlainText('  Crossfold handles\nasync documents.  '), {
    characterCount: 34,
    wordCount: 4,
    preview: 'Crossfold handles async documents.',
    searchableText: 'Crossfold handles async documents.'
  });
});

test('invalid UTF-8 and null bytes cannot enter the searchable index', () => {
  assert.throws(() => analyzePlainText(Buffer.from([0xc3, 0x28])), /UTF-8/);
  assert.throws(() => analyzePlainText('safe\u0000unsafe'), /null bytes/);
});

test('processing gets three total attempts before it is exhausted', () => {
  assert.equal(isRetryableAttempt(1), true);
  assert.equal(isRetryableAttempt(2), true);
  assert.equal(isRetryableAttempt(3), false);
});
