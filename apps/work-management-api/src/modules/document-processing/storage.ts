import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

import { config } from '../../config.js';
import { maximumDocumentBytes } from './document-core.js';

const storage = new S3Client({
  endpoint: config.s3Endpoint,
  region: 'garage',
  forcePathStyle: true,
  credentials: { accessKeyId: config.s3AccessKey, secretAccessKey: config.s3SecretKey }
});

export interface StoredDocument {
  byteSize: number;
  sha256: string;
}

export async function uploadDocumentObject(
  source: Readable,
  objectKey: string,
  contentType: string
): Promise<StoredDocument> {
  const hash = createHash('sha256');
  let byteSize = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      byteSize += chunk.length;
      if (byteSize > maximumDocumentBytes) {
        callback(new Error('Document file must be 25 MB or smaller.'));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    }
  });

  const upload = new Upload({
    client: storage,
    params: { Bucket: config.s3Bucket, Key: objectKey, Body: counter, ContentType: contentType },
    partSize: 5 * 1024 * 1024,
    queueSize: 1,
    leavePartsOnError: false
  });
  const transfer = pipeline(source, counter);

  try {
    await Promise.all([upload.done(), transfer]);
    if (byteSize === 0) {
      throw new Error('Document file must not be empty.');
    }
    return { byteSize, sha256: hash.digest('hex') };
  } catch (error) {
    await upload.abort().catch(() => undefined);
    throw error;
  }
}

export async function readDocumentObject(objectKey: string): Promise<Buffer> {
  const result = await storage.send(new GetObjectCommand({ Bucket: config.s3Bucket, Key: objectKey }));
  if (!result.Body) {
    throw new Error('Document object has no content.');
  }

  const chunks: Buffer[] = [];
  let byteSize = 0;
  for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
    const buffer = Buffer.from(chunk);
    byteSize += buffer.length;
    if (byteSize > maximumDocumentBytes) {
      throw new Error('Stored document exceeds the processing size limit.');
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, byteSize);
}

export async function deleteDocumentObject(objectKey: string): Promise<void> {
  await storage.send(new DeleteObjectCommand({ Bucket: config.s3Bucket, Key: objectKey }));
}
