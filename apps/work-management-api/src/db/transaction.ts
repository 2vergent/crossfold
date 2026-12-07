import type { PoolClient } from 'pg';

import { pool } from './pool.js';

export async function withTransaction<T>(
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original error if the connection is no longer usable.
    }

    throw error;
  } finally {
    client.release();
  }
}
