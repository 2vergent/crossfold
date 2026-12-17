import { createHash } from 'node:crypto';

import { pool } from '../../db/pool.js';
import { analyzePlainText, isRetryableAttempt } from './document-core.js';
import { DocumentProcessingError } from './processing-error.js';
import { readDocumentObject } from './storage.js';

export type DocumentProcessingResult = 'processed' | 'already-finished';

interface DocumentRow {
  id: string;
  objectKey: string;
  sha256: string;
  status: string;
  attemptCount: number;
  generation: number;
}

export async function processDocument(documentId: string, expectedGeneration?: number): Promise<DocumentProcessingResult> {
  const client = await pool.connect();
  let attempt = 0;
  let objectKey = '';
  let expectedHash = '';
  let ownsLock = false;

  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [documentId]);
    ownsLock = true;

    await client.query('BEGIN');
    const found = await client.query<DocumentRow>(
      `SELECT id, object_key AS "objectKey", sha256, status, attempt_count AS "attemptCount",
              processing_generation AS generation
         FROM documents WHERE id = $1 FOR UPDATE`,
      [documentId]
    );
    const document = found.rows[0];
    if (!document) {
      // A delivery can outlive an explicitly deleted/reset test record. It has no work left to do.
      await client.query('COMMIT');
      return 'already-finished';
    }
    if (expectedGeneration !== undefined && expectedGeneration !== document.generation) {
      await client.query('COMMIT');
      return 'already-finished';
    }
    if (document.status === 'processed' || document.status === 'failed') {
      await client.query('COMMIT');
      return 'already-finished';
    }

    attempt = document.attemptCount + 1;
    objectKey = document.objectKey;
    expectedHash = document.sha256;
    await client.query(
      `UPDATE documents SET status = 'processing', attempt_count = $2, updated_at = now(), last_error = NULL WHERE id = $1`,
      [documentId, attempt]
    );
    const attemptRow = await client.query<{ id: string }>(
      `INSERT INTO document_processing_attempts (document_id, generation, attempt_number, status)
       VALUES ($1, $2, $3, 'processing') RETURNING id`,
      [documentId, document.generation, attempt]
    );
    await client.query('COMMIT');

    try {
      const content = await readDocumentObject(objectKey);
      const actualHash = createHash('sha256').update(content).digest('hex');
      if (actualHash !== expectedHash) {
        throw new Error('Stored document checksum does not match its upload checksum.');
      }
      const analysis = analyzePlainText(content);

      await client.query('BEGIN');
      await client.query(
        `UPDATE documents
            SET status = 'processed', word_count = $2, character_count = $3,
                preview = $4, searchable_text = $5,
                metadata = jsonb_build_object('wordCount', $2::integer, 'characterCount', $3::integer, 'sha256', $6::text),
                last_error = NULL, processed_at = now(), updated_at = now()
          WHERE id = $1`,
        [documentId, analysis.wordCount, analysis.characterCount, analysis.preview, analysis.searchableText, actualHash]
      );
      await client.query(
        `UPDATE document_processing_attempts SET status = 'succeeded', finished_at = now() WHERE id = $1`,
        [attemptRow.rows[0]!.id]
      );
      await client.query('COMMIT');
      return 'processed';
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown document processing error.';
      const retryable = isRetryableAttempt(attempt);
      await client.query('ROLLBACK').catch(() => undefined);
      await client.query('BEGIN');
      await client.query(
        `UPDATE documents
            SET status = CASE WHEN $2 THEN 'failed' ELSE 'queued' END,
                last_error = $3, updated_at = now(),
                processed_at = CASE WHEN $2 THEN now() ELSE processed_at END
          WHERE id = $1 AND processing_generation = $4`,
        [documentId, !retryable, message, document.generation]
      );
      await client.query(
        `UPDATE document_processing_attempts
            SET status = CASE WHEN $2 THEN 'failed' ELSE 'retrying' END,
                error_message = $3, finished_at = now()
          WHERE document_id = $1 AND generation = $4 AND attempt_number = $5`,
        [documentId, !retryable, message, document.generation, attempt]
      );
      await client.query('COMMIT');
      throw new DocumentProcessingError(message, attempt, retryable);
    }
  } catch (error) {
    if (error instanceof DocumentProcessingError) {
      throw error;
    }
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    if (ownsLock) {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [documentId]).catch(() => undefined);
    }
    client.release();
  }
}
