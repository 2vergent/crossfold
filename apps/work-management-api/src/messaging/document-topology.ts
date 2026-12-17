import type { Channel } from 'amqplib';

export const documentExchange = 'crossfold.documents';
export const documentRetryExchange = 'crossfold.documents.retry';
export const documentDeadExchange = 'crossfold.documents.dead';
export const documentQueue = 'crossfold.documents.processing';
export const documentRetryQueue = 'crossfold.documents.retry.1s';
export const documentDeadQueue = 'crossfold.documents.dead';
export const documentRoutingKey = 'document.process';
export const documentRetryRoutingKey = 'document.retry';
export const documentDeadRoutingKey = 'document.dead';

export async function assertDocumentTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(documentExchange, 'direct', { durable: true });
  await channel.assertExchange(documentRetryExchange, 'direct', { durable: true });
  await channel.assertExchange(documentDeadExchange, 'direct', { durable: true });

  await channel.assertQueue(documentQueue, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': documentDeadExchange,
      'x-dead-letter-routing-key': documentDeadRoutingKey
    }
  });
  await channel.assertQueue(documentRetryQueue, {
    durable: true,
    arguments: {
      'x-message-ttl': 1000,
      'x-dead-letter-exchange': documentExchange,
      'x-dead-letter-routing-key': documentRoutingKey
    }
  });
  await channel.assertQueue(documentDeadQueue, { durable: true });

  await channel.bindQueue(documentQueue, documentExchange, documentRoutingKey);
  await channel.bindQueue(documentRetryQueue, documentRetryExchange, documentRetryRoutingKey);
  await channel.bindQueue(documentDeadQueue, documentDeadExchange, documentDeadRoutingKey);
}
