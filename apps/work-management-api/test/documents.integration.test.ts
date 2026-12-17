import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';

import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { handleDocumentDelivery } from '../src/modules/document-processing/consumer.js';
import { processDocument } from '../src/modules/document-processing/processor.js';
import { deleteDocumentObject } from '../src/modules/document-processing/storage.js';
import { assertDocumentTopology, documentDeadQueue, documentQueue, documentRetryQueue } from '../src/messaging/document-topology.js';
import { dispatchPendingOutboxEvents } from '../src/messaging/outbox.js';

const databaseName = decodeURIComponent(new URL(config.databaseUrl).pathname.slice(1));
if (!databaseName.endsWith('_test')) {
  throw new Error('Document integration tests require DATABASE_URL to end in _test.');
}

const app = buildApp({ logger: false });
let broker: ChannelModel;
let channel: ConfirmChannel;

before(async () => {
  await app.ready();
  broker = await amqp.connect(config.amqpUrl);
  channel = await broker.createConfirmChannel();
  await assertDocumentTopology(channel);
  await channel.purgeQueue(documentQueue);
  await channel.purgeQueue(documentRetryQueue);
  await channel.purgeQueue(documentDeadQueue);
  await pool.query('TRUNCATE TABLE document_processing_attempts, documents, outbox_events RESTART IDENTITY CASCADE');
});

after(async () => {
  const stored = await pool.query<{ objectKey: string }>('SELECT object_key AS "objectKey" FROM documents');
  for (const row of stored.rows) {
    await deleteDocumentObject(row.objectKey).catch(() => undefined);
  }
  await channel.purgeQueue(documentQueue);
  await channel.purgeQueue(documentRetryQueue);
  await channel.purgeQueue(documentDeadQueue);
  await pool.query('TRUNCATE TABLE document_processing_attempts, documents, outbox_events RESTART IDENTITY CASCADE');
  await channel.close();
  await broker.close();
  await app.close();
});

test('document upload is stored, published through the outbox, processed, indexed, and idempotent', async () => {
  const content = 'Crossfold processes an asynchronous workload for search.';
  const invalid = await app.inject({
    method: 'POST', url: '/api/v1/documents',
    headers: { 'content-type': 'multipart/form-data; boundary=crossfold-boundary' },
    payload: multipartBody('report.pdf', 'application/pdf', content)
  });
  assert.equal(invalid.statusCode, 400);

  const uploaded = await upload('report.txt', Buffer.from(content));
  assert.equal(uploaded.statusCode, 202);
  const document = uploaded.json<{ id: string; status: string }>();
  assert.equal(document.status, 'queued');
  const retryWhileQueued = await app.inject({ method: 'POST', url: `/api/v1/documents/${document.id}/retry` });
  assert.equal(retryWhileQueued.statusCode, 409);

  const outbox = await pool.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM outbox_events WHERE aggregate_id = $1 AND published_at IS NULL',
    [document.id]
  );
  assert.equal(outbox.rows[0]?.count, '1');
  assert.equal(await dispatchPendingOutboxEvents(channel), 1);

  const message = await getMessage(documentQueue);
  assert.ok(message);
  await handleDocumentDelivery(channel, message, processDocument);

  const detailResponse = await app.inject({ method: 'GET', url: `/api/v1/documents/${document.id}` });
  assert.equal(detailResponse.statusCode, 200);
  const detail = detailResponse.json<{
    status: string;
    byteSize: number;
    sha256: string;
    wordCount: number;
    preview: string;
    metadata: { sha256: string };
    attemptCount: number;
    lastError: string | null;
  }>();
  assert.equal(detail.status, 'processed', JSON.stringify(detail));
  assert.equal(detail.byteSize, Buffer.byteLength(content));
  assert.equal(detail.sha256.length, 64);
  assert.equal(detail.metadata.sha256, detail.sha256);
  assert.equal(detail.wordCount, 7);
  assert.equal(detail.preview, content);

  const search = await app.inject({ method: 'GET', url: '/api/v1/documents?q=asynchronous%20workload' });
  assert.equal(search.statusCode, 200);
  assert.ok(search.json<{ documents: Array<{ id: string }> }>().documents.some((item) => item.id === document.id));
  assert.equal(await processDocument(document.id), 'already-finished');
});

test('invalid UTF-8 retries twice, records terminal failure, and dead-letters exhausted work', async () => {
  const uploaded = await upload('invalid-utf8.txt', Buffer.from([0xc3, 0x28]));
  assert.equal(uploaded.statusCode, 202);
  const document = uploaded.json<{ id: string }>();
  await dispatchPendingOutboxEvents(channel);

  const firstDelivery = await getMessage(documentQueue);
  assert.ok(firstDelivery);
  await handleDocumentDelivery(channel, firstDelivery, processDocument);
  const secondDelivery = await waitForMessage(documentQueue);
  await handleDocumentDelivery(channel, secondDelivery, processDocument);
  const thirdDelivery = await waitForMessage(documentQueue);
  await handleDocumentDelivery(channel, thirdDelivery, processDocument);

  const detail = await app.inject({ method: 'GET', url: `/api/v1/documents/${document.id}` });
  assert.equal(detail.json<{ status: string; attemptCount: number; lastError: string }>().status, 'failed', detail.body);
  assert.equal(detail.json<{ status: string; attemptCount: number }>().attemptCount, 3);
  assert.match(detail.json<{ lastError: string }>().lastError, /UTF-8/);
  assert.equal((await channel.checkQueue(documentDeadQueue)).messageCount, 1);

  const retry = await app.inject({ method: 'POST', url: `/api/v1/documents/${document.id}/retry` });
  assert.equal(retry.statusCode, 202);
  assert.deepEqual(retry.json(), { id: document.id, status: 'queued', generation: 2 });
  assert.equal(await dispatchPendingOutboxEvents(channel), 1);
  const retryOne = await getMessage(documentQueue);
  assert.ok(retryOne);
  await handleDocumentDelivery(channel, retryOne, processDocument);
  const retryTwo = await waitForMessage(documentQueue);
  await handleDocumentDelivery(channel, retryTwo, processDocument);
  const retryThree = await waitForMessage(documentQueue);
  await handleDocumentDelivery(channel, retryThree, processDocument);
  const finalDetail = await app.inject({ method: 'GET', url: `/api/v1/documents/${document.id}` });
  assert.equal(finalDetail.json<{ status: string; attemptCount: number }>().attemptCount, 3);
  assert.equal((await channel.checkQueue(documentDeadQueue)).messageCount, 2);
});

test('a stale delivery for an already-removed document is completed without retry', async () => {
  const uploaded = await upload('removed.txt', Buffer.from('This document will be removed before delivery.'));
  const document = uploaded.json<{ id: string }>();
  await dispatchPendingOutboxEvents(channel);
  const message = await getMessage(documentQueue);
  assert.ok(message);
  const deadCount = (await channel.checkQueue(documentDeadQueue)).messageCount;
  const stored = await pool.query<{ objectKey: string }>(
    'SELECT object_key AS "objectKey" FROM documents WHERE id = $1', [document.id]
  );
  await deleteDocumentObject(stored.rows[0]!.objectKey);
  await pool.query('DELETE FROM documents WHERE id = $1', [document.id]);

  await handleDocumentDelivery(channel, message, processDocument);

  assert.equal((await channel.checkQueue(documentQueue)).messageCount, 0);
  assert.equal((await channel.checkQueue(documentRetryQueue)).messageCount, 0);
  assert.equal((await channel.checkQueue(documentDeadQueue)).messageCount, deadCount);
});

test('metrics expose API request counts with route templates', async () => {
  await app.inject({ method: 'GET', url: '/api/v1/documents' });
  const metrics = await app.inject({ method: 'GET', url: '/metrics' });
  assert.equal(metrics.statusCode, 200);
  assert.match(metrics.body, /crossfold_http_requests_total/);
  assert.doesNotMatch(metrics.body, /invalid-utf8\.txt/);
});

async function upload(filename: string, content: Buffer) {
  const boundary = 'crossfold-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/plain\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  return app.inject({
    method: 'POST', url: '/api/v1/documents',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload
  });
}

function multipartBody(filename: string, contentType: string, content: string): Buffer {
  return Buffer.from(
    `--crossfold-boundary\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n${content}\r\n--crossfold-boundary--\r\n`
  );
}

async function getMessage(queue: string) {
  const result = await channel.get(queue, { noAck: false });
  return result === false ? null : result;
}

async function waitForMessage(queue: string) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const message = await getMessage(queue);
    if (message) {
      return message;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for a message on ${queue}.`);
}
