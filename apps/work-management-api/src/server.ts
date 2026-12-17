import { config } from './config.js';
import { buildApp } from './app.js';
import { startOutboxPublisher } from './messaging/outbox-publisher.js';

const app = buildApp();
const stopOutboxPublisher = startOutboxPublisher(app.log);

process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error({ err: error }, 'Could not start the API');
  await stopOutboxPublisher();
  await app.close();
  process.exitCode = 1;
}

async function shutdown(): Promise<void> {
  await stopOutboxPublisher();
  await app.close();
}
