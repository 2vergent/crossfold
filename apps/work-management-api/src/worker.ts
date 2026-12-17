import { createServer } from 'node:http';
import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';

import { config } from './config.js';
import { pool } from './db/pool.js';
import { handleDocumentDelivery } from './modules/document-processing/consumer.js';
import { processDocument } from './modules/document-processing/processor.js';
import {
  documentQueueMessages,
  registry
} from './observability/metrics.js';
import {
  assertDocumentTopology,
  documentDeadQueue,
  documentQueue,
  documentRetryQueue
} from './messaging/document-topology.js';

const metricsPort = Number(process.env.WORKER_METRICS_PORT ?? 9464);
let stopping = false;
let connection: ChannelModel | undefined;
let channel: ConfirmChannel | undefined;
let consumerTag: string | undefined;
let shutdownPromise: Promise<void> | undefined;
const activeDeliveries = new Set<Promise<void>>();

const metricsServer = createServer(async (request, response) => {
  if (request.url !== '/metrics') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': registry.contentType });
  response.end(await registry.metrics());
});

await new Promise<void>((resolve, reject) => {
  metricsServer.once('error', reject);
  metricsServer.listen(metricsPort, '0.0.0.0', resolve);
});

process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });

try {
  await runWorker();
} finally {
  await shutdown();
}

async function runWorker(): Promise<void> {
  while (!stopping) {
    try {
      const currentConnection = await amqp.connect(config.amqpUrl);
      connection = currentConnection;
      let disconnected = false;
      currentConnection.on('close', () => { disconnected = true; });
      currentConnection.on('error', (error: Error) => console.error('RabbitMQ connection error.', error));
      const currentChannel = await currentConnection.createConfirmChannel();
      channel = currentChannel;
      await assertDocumentTopology(currentChannel);
      await currentChannel.prefetch(1);
      const queueChannel = currentChannel;
      const consumer = await queueChannel.consume(documentQueue, (message) => {
        if (message) {
          const delivery = handleDocumentDelivery(queueChannel, message, processDocument).catch((error) => {
            console.error('Document delivery handler failed.', error);
            try {
              queueChannel.nack(message, false, true);
            } catch {
              // Closing the channel returns any unacknowledged delivery to RabbitMQ.
            }
          });
          activeDeliveries.add(delivery);
          void delivery.finally(() => activeDeliveries.delete(delivery));
        }
      }, { noAck: false });
      consumerTag = consumer.consumerTag;

      while (!stopping && !disconnected) {
        await updateQueueMetrics(queueChannel);
        await delay(2000);
      }
    } catch (error) {
      if (!stopping) {
        console.error('Document worker will reconnect to RabbitMQ.', error);
        await delay(2000);
      }
    } finally {
      if (channel && consumerTag) {
        await channel.cancel(consumerTag).catch(() => undefined);
      }
      consumerTag = undefined;
      await channel?.close().catch(() => undefined);
      await connection?.close().catch(() => undefined);
      channel = undefined;
      connection = undefined;
    }
  }
}

async function updateQueueMetrics(current: ConfirmChannel): Promise<void> {
  for (const [name, queue] of [['processing', documentQueue], ['dead', documentDeadQueue]] as const) {
    const state = await current.checkQueue(queue);
    documentQueueMessages.set({ queue: name }, state.messageCount);
  }
  const retry = await current.checkQueue(documentRetryQueue);
  documentQueueMessages.set({ queue: 'retry' }, retry.messageCount);
}

function shutdown(): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }
  stopping = true;
  shutdownPromise = (async () => {
    if (channel && consumerTag) {
      await channel.cancel(consumerTag).catch(() => undefined);
    }
    await Promise.allSettled([...activeDeliveries]);
    await channel?.close().catch(() => undefined);
    await connection?.close().catch(() => undefined);
    await new Promise<void>((resolve) => metricsServer.close(() => resolve()));
    await pool.end().catch(() => undefined);
  })();
  return shutdownPromise;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
