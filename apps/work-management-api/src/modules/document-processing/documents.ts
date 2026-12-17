import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { ApiError } from '../../errors.js';
import { maximumDocumentBytes, validateDocumentUpload } from './document-core.js';
import { deleteDocumentObject, uploadDocumentObject } from './storage.js';

interface DocumentParams {
  documentId: string;
}

interface SearchQuery {
  q?: string;
}

const documentIdSchema = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
};

export function registerDocumentRoutes(app: FastifyInstance): void {
  app.post('/api/v1/documents', async (request, reply) => {
    const file = await request.file();
    if (!file) {
      throw new ApiError(400, 'Upload one document in the file field.');
    }

    try {
      validateDocumentUpload(file.filename, file.mimetype, 1);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Invalid document upload.');
    }

    const objectKey = randomUUID();
    let stored: Awaited<ReturnType<typeof uploadDocumentObject>>;
    try {
      stored = await uploadDocumentObject(file.file, objectKey, 'text/plain');
    } catch (error) {
      request.log.error({ err: error }, 'Document object upload failed');
      throw new ApiError(503, 'Document storage is temporarily unavailable.');
    }

    try {
      if (file.file.truncated || stored.byteSize > maximumDocumentBytes) {
        throw new ApiError(413, 'Document file must be 25 MB or smaller.');
      }
      const details = validateDocumentUpload(file.filename, file.mimetype, stored.byteSize);

      const document = await withTransaction(async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO documents (filename, content_type, byte_size, sha256, object_key)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [details.filename, details.contentType, stored.byteSize, stored.sha256, objectKey]
        );
        const id = inserted.rows[0]?.id;
        if (!id) {
          throw new Error('Document insert returned no row.');
        }

        await client.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('document.processing.requested', 'document', $1, $2)`,
          [id, { documentId: id, generation: 1 }]
        );
        return { id };
      });

      return reply.code(202).send({ ...document, status: 'queued' });
    } catch (error) {
      await deleteDocumentObject(objectKey).catch((deleteError) => {
        request.log.error({ err: deleteError, objectKey }, 'Failed to remove an orphaned document object');
      });
      if (error instanceof ApiError) {
        throw error;
      }
      throw error;
    }
  });

  app.get<{ Params: DocumentParams }>(
    '/api/v1/documents/:documentId',
    { schema: { params: { type: 'object', required: ['documentId'], properties: { documentId: documentIdSchema } } } },
    async (request) => {
      const result = await pool.query(
        `SELECT id, filename, content_type AS "contentType", byte_size::integer AS "byteSize",
                sha256, status, attempt_count AS "attemptCount", word_count AS "wordCount",
                character_count AS "characterCount", preview, metadata, last_error AS "lastError",
                created_at AS "createdAt", processed_at AS "processedAt"
           FROM documents WHERE id = $1`,
        [request.params.documentId]
      );
      const document = result.rows[0];
      if (!document) {
        throw new ApiError(404, 'Document not found.');
      }
      return document;
    }
  );

  app.post<{ Params: DocumentParams }>(
    '/api/v1/documents/:documentId/retry',
    { schema: { params: { type: 'object', required: ['documentId'], properties: { documentId: documentIdSchema } } } },
    async (request, reply) => {
      const result = await withTransaction(async (client) => {
        const found = await client.query<{ id: string; status: string; generation: number }>(
          `SELECT id, status, processing_generation AS generation
             FROM documents WHERE id = $1 FOR UPDATE`,
          [request.params.documentId]
        );
        const document = found.rows[0];
        if (!document) {
          throw new ApiError(404, 'Document not found.');
        }
        if (document.status !== 'failed') {
          throw new ApiError(409, 'Only failed documents can be retried.');
        }

        const generation = document.generation + 1;
        await client.query(
          `UPDATE documents
              SET status = 'queued', processing_generation = $2, attempt_count = 0,
                  last_error = NULL, processed_at = NULL, updated_at = now()
            WHERE id = $1`,
          [document.id, generation]
        );
        await client.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('document.processing.requested', 'document', $1, $2)`,
          [document.id, { documentId: document.id, generation }]
        );
        return { id: document.id, status: 'queued', generation };
      });
      return reply.code(202).send(result);
    }
  );

  app.get<{ Querystring: SearchQuery }>('/api/v1/documents', {
    schema: {
      querystring: {
        type: 'object', additionalProperties: false,
        properties: { q: { type: 'string', maxLength: 200 } }
      }
    }
  }, async (request) => {
    const query = request.query.q?.trim() ?? '';
    const result = await pool.query(
      `SELECT id, filename, status, preview, created_at AS "createdAt", processed_at AS "processedAt"
         FROM documents
        WHERE $1 = '' OR search_vector @@ plainto_tsquery('simple', $1)
        ORDER BY created_at DESC, id
        LIMIT 50`,
      [query]
    );
    return { documents: result.rows };
  });
}
