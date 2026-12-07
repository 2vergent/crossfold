import Fastify from 'fastify';

import { pool } from './db/pool.js';
import { ApiError } from './errors.js';
import { registerAssetRoutes } from './modules/asset-management/assets.js';
import { registerEmployeeRoutes } from './modules/work-management/employees.js';

export function buildApp(options: { logger?: boolean } = {}) {
  const app = Fastify({ logger: options.logger ?? true });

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

  return app;
}
