import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';

import { handleDocumentDelivery } from '../src/modules/document-processing/consumer.js';
import { DocumentProcessingError } from '../src/modules/document-processing/processing-error.js';

function delivery(documentId = '9f6b753c-2f63-41a5-8eb4-61ca6b14ec55'): ConsumeMessage {
  return {
    content: Buffer.from(JSON.stringify({ eventType: 'document.processing.requested', documentId })),
    fields: {} as ConsumeMessage['fields'],
    properties: { messageId: documentId } as ConsumeMessage['properties']
  };
}

function channel() {
  const calls: string[] = [];
  const fake = {
    publish: (_exchange: string, _key: string, _content: Buffer, _options: unknown, confirm: (error?: Error | null) => void) => {
      calls.push('publish');
      confirm();
      return true;
    },
    ack: () => calls.push('ack'),
    nack: (_message: ConsumeMessage, _all: boolean, requeue: boolean) => calls.push(requeue ? 'nack-requeue' : 'nack-dead')
  } as unknown as ConfirmChannel;
  return { fake, calls };
}

test('successful and duplicate document deliveries are acknowledged', async () => {
  const { fake, calls } = channel();
  await handleDocumentDelivery(fake, delivery(), async () => 'processed');
  assert.deepEqual(calls, ['ack']);
});

test('transient processing failures are confirmed to the delayed retry queue before ack', async () => {
  const { fake, calls } = channel();
  await handleDocumentDelivery(fake, delivery(), async () => {
    throw new DocumentProcessingError('temporary parse issue', 1, true);
  });
  assert.deepEqual(calls, ['publish', 'ack']);
});

test('exhausted processing failures are dead-lettered', async () => {
  const { fake, calls } = channel();
  await handleDocumentDelivery(fake, delivery(), async () => {
    throw new DocumentProcessingError('invalid UTF-8', 3, false);
  });
  assert.deepEqual(calls, ['nack-dead']);
});

test('malformed messages are dead-lettered without calling the processor', async () => {
  const { fake, calls } = channel();
  let processorCalled = false;
  await handleDocumentDelivery(fake, { ...delivery(), content: Buffer.from('{') }, async () => {
    processorCalled = true;
    return 'processed';
  });
  assert.equal(processorCalled, false);
  assert.deepEqual(calls, ['nack-dead']);
});
