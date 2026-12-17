import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';
import type { FastifyBaseLogger } from 'fastify';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { pendingOutboxEvents } from '../observability/metrics.js';
import { assertDocumentTopology } from './document-topology.js';
import { dispatchPendingOutboxEvents } from './outbox.js';

export function startOutboxPublisher(logger: FastifyBaseLogger): () => Promise<void> {
  let stopping = false;
  let connection: ChannelModel | undefined;
  let channel: ConfirmChannel | undefined;

  const task = run();
  return async () => {
    stopping = true;
    await connection?.close().catch(() => undefined);
    await task;
  };

  async function run(): Promise<void> {
    while (!stopping) {
      try {
        const currentConnection = await amqp.connect(config.amqpUrl);
        connection = currentConnection;
        let disconnected = false;
        currentConnection.on('close', () => { disconnected = true; });
        const currentChannel = await currentConnection.createConfirmChannel();
        channel = currentChannel;
        await assertDocumentTopology(currentChannel);

        while (!stopping && !disconnected) {
          await dispatchPendingOutboxEvents(currentChannel);
          const pending = await pool.query<{ count: string }>(
            'SELECT count(*)::text AS count FROM outbox_events WHERE published_at IS NULL'
          );
          pendingOutboxEvents.set(Number(pending.rows[0]?.count ?? 0));
          await delay(1000);
        }
      } catch (error) {
        if (!stopping) {
          logger.warn({ err: error }, 'Outbox publisher will reconnect');
          await delay(2000);
        }
      } finally {
        await channel?.close().catch(() => undefined);
        await connection?.close().catch(() => undefined);
        channel = undefined;
        connection = undefined;
      }
    }
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
