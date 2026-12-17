const port = Number(process.env.PORT ?? 3000);
const databaseUrl = process.env.DATABASE_URL;
const amqpUrl = process.env.AMQP_URL ?? 'amqp://crossfold:crossfold_local_dev@localhost:5672';
const s3Endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:3900';
const s3Bucket = process.env.S3_BUCKET ?? 'crossfold-documents';
const s3AccessKey = process.env.S3_ACCESS_KEY ?? 'GK00000000000000000000000000000000';
const s3SecretKey = process.env.S3_SECRET_KEY ?? '0000000000000000000000000000000000000000000000000000000000000000';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port.');
}

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required. Copy .env.example to .env and set the local database values.');
}

export const config = {
  databaseUrl,
  amqpUrl,
  s3Endpoint,
  s3Bucket,
  s3AccessKey,
  s3SecretKey,
  host: '0.0.0.0',
  port
};
