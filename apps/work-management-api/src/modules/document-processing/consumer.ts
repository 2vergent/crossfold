import { performance } from 'node:perf_hooks';
import type { ConfirmChannel, Message } from 'amqplib';

import {
  documentProcessing,
  documentProcessingDuration
} from '../../observability/metrics.js';
import {
  documentRetryExchange,
  documentRetryRoutingKey
} from '../../messaging/document-topology.js';
import { publishConfirmed } from '../../messaging/publish-confirmed.js';
import { DocumentProcessingError } from './processing-error.js';

type ProcessDocument = (documentId: string, generation?: number) => Promise<'processed' | 'already-finished'>;

export async function handleDocumentDelivery(
  channel: ConfirmChannel,
  message: Message,
  process: ProcessDocument
): Promise<void> {
  let event: { eventType?: string; documentId?: string; generation?: number };
  try {
    event = JSON.parse(message.content.toString()) as { eventType?: string; documentId?: string; generation?: number };
  } catch {
    channel.nack(message, false, false);
    return;
  }
  if (event.eventType !== 'document.processing.requested' || !isUuid(event.documentId)
      || (event.generation !== undefined && (!Number.isSafeInteger(event.generation) || event.generation < 1))) {
    channel.nack(message, false, false);
    return;
  }

  const startedAt = performance.now();
  try {
    await process(event.documentId, event.generation);
    documentProcessing.inc({ outcome: 'succeeded' });
    channel.ack(message);
  } catch (error) {
    if (error instanceof DocumentProcessingError && error.retryable) {
      await publishConfirmed(
        channel,
        documentRetryExchange,
        documentRetryRoutingKey,
        message.content,
        message.properties.messageId ?? event.documentId,
        { 'x-attempt': error.attempt }
      );
      documentProcessing.inc({ outcome: 'retrying' });
      channel.ack(message);
      return;
    }

    if (error instanceof DocumentProcessingError) {
      documentProcessing.inc({ outcome: 'failed' });
      channel.nack(message, false, false);
      return;
    }

    // Infrastructure errors are delayed and retried; outages must not discard accepted work.
    console.error('Document processing infrastructure error; retrying after the queue delay.', error);
    await publishConfirmed(
      channel,
      documentRetryExchange,
      documentRetryRoutingKey,
      message.content,
      message.properties.messageId ?? event.documentId,
      { 'x-infrastructure-retry': true }
    );
    channel.ack(message);
  } finally {
    documentProcessingDuration.observe((performance.now() - startedAt) / 1000);
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
