import { pool } from '../db/pool.js';
import { deleteDocumentObject } from '../modules/document-processing/storage.js';

const databaseName = new URL(pool.options.connectionString!).pathname.slice(1);

if (databaseName !== 'crossfold_load_test') {
  throw new Error('Refusing to reset documents unless DATABASE_URL points to crossfold_load_test.');
}

try {
  const result = await pool.query<{ objectKey: string }>(
    'SELECT object_key AS "objectKey" FROM documents'
  );
  for (const row of result.rows) {
    await deleteDocumentObject(row.objectKey);
  }
  await pool.query('TRUNCATE document_processing_attempts, documents, outbox_events RESTART IDENTITY CASCADE');
  console.info(`Removed ${result.rowCount ?? 0} load-test documents and their stored objects.`);
} finally {
  await pool.end();
}
