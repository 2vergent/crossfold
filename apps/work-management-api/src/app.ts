import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { performance } from 'node:perf_hooks';

import { pool } from './db/pool.js';
import { ApiError } from './errors.js';
import { registerAssetRoutes } from './modules/asset-management/assets.js';
import { registerEmployeeRoutes } from './modules/work-management/employees.js';
import { registerDocumentRoutes } from './modules/document-processing/documents.js';
import { registry, recordHttpRequest } from './observability/metrics.js';

export function buildApp(options: { logger?: boolean } = {}) {
  const app = Fastify({ logger: options.logger ?? true });
  const requestStartTimes = new WeakMap<object, number>();

  app.register(multipart, {
    limits: { files: 1, fields: 0, parts: 1, fileSize: 25 * 1024 * 1024 }
  });

  app.addHook('onRequest', async (request) => {
    requestStartTimes.set(request, performance.now());
  });

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unmatched';
    if (route !== '/metrics') {
      const startedAt = requestStartTimes.get(request) ?? performance.now();
      recordHttpRequest(request.method, route, reply.statusCode, (performance.now() - startedAt) / 1000);
    }
  });

  app.addHook('onClose', async () => {
    await pool.end();
  });

  app.get('/health', async (request, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok' };
    } catch (error) {
      request.log.error({ err: error }, 'Database health check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  app.get('/metrics', async (_request, reply) => {
    return reply.type(registry.contentType).send(await registry.metrics());
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ error: 'Route not found.' });
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }

    if (typeof error === 'object' && error !== null && 'validation' in error && error.validation) {
      return reply.code(400).send({ error: 'Request validation failed.' });
    }

    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({ error: 'Internal server error.' });
  });

  registerEmployeeRoutes(app);
  registerAssetRoutes(app);
  registerDocumentRoutes(app);

  return app;
}
