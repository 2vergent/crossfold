import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry
} from '@prometheus-io/client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

const httpRequests = new Counter({
  name: 'crossfold_http_requests_total',
  help: 'HTTP requests served by Crossfold.',
  labelNames: ['method', 'route', 'status_class'],
  registers: [registry]
});

const httpDuration = new Histogram({
  name: 'crossfold_http_request_duration_seconds',
  help: 'HTTP request duration in seconds.',
  labelNames: ['method', 'route'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry]
});

export const documentProcessing = new Counter({
  name: 'crossfold_document_processing_total',
  help: 'Document processing outcomes.',
  labelNames: ['outcome'],
  registers: [registry]
});

export const documentProcessingDuration = new Histogram({
  name: 'crossfold_document_processing_duration_seconds',
  help: 'Time spent processing a document in seconds.',
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry]
});

export const pendingOutboxEvents = new Gauge({
  name: 'crossfold_outbox_pending_events',
  help: 'Number of unpublished outbox events.',
  registers: [registry]
});

export const documentQueueMessages = new Gauge({
  name: 'crossfold_document_queue_messages',
  help: 'Messages currently ready in each document queue.',
  labelNames: ['queue'],
  registers: [registry]
});

export function recordHttpRequest(method: string, route: string, statusCode: number, seconds: number): void {
  const labels = { method, route, status_class: `${Math.floor(statusCode / 100)}xx` };
  httpRequests.inc(labels);
  httpDuration.observe({ method, route }, seconds);
}
