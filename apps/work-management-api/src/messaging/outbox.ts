import type { ConfirmChannel } from 'amqplib';
import type { QueryResultRow } from 'pg';

import { pool } from '../db/pool.js';
import { documentExchange, documentRoutingKey } from './document-topology.js';
import { publishConfirmed } from './publish-confirmed.js';

interface OutboxEvent extends QueryResultRow {
  id: string;
  eventType: string;
  payload: { documentId: string };
}

export async function dispatchPendingOutboxEvents(
  channel: ConfirmChannel,
  limit = 25
): Promise<number> {
  let published = 0;

  for (let index = 0; index < limit; index += 1) {
    const client = await pool.connect();
    let event: OutboxEvent | undefined;
    try {
      await client.query('BEGIN');
      const result = await client.query<OutboxEvent>(
        `SELECT id, event_type AS "eventType", payload
           FROM outbox_events
          WHERE published_at IS NULL
          ORDER BY created_at, id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
          `
      );
      event = result.rows[0];
      if (!event) {
        await client.query('COMMIT');
        break;
      }

      const message = Buffer.from(JSON.stringify({
        eventId: event.id,
        eventType: event.eventType,
        ...event.payload
      }));
      await publishConfirmed(channel, documentExchange, documentRoutingKey, message, event.id);
      await client.query(
        'UPDATE outbox_events SET published_at = now(), publish_attempts = publish_attempts + 1, last_error = NULL WHERE id = $1',
        [event.id]
      );
      await client.query('COMMIT');
      published += 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (event) {
        await pool.query(
          `UPDATE outbox_events
              SET publish_attempts = publish_attempts + 1, last_error = $2
            WHERE id = $1 AND published_at IS NULL`,
          [event.id, error instanceof Error ? error.message.slice(0, 500) : 'Unknown publish error']
        ).catch(() => undefined);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return published;
}
