import assert from 'node:assert/strict';
import { test } from 'node:test';

import { recordHttpRequest, registry } from '../src/observability/metrics.js';

test('HTTP metrics use the route template and a bounded status class', async () => {
  recordHttpRequest('GET', '/api/v1/documents/:documentId', 503, 0.125);
  const metrics = await registry.metrics();

  assert.match(metrics, /crossfold_http_requests_total\{method="GET",route="\/api\/v1\/documents\/:documentId",status_class="5xx"\} 1/);
  assert.match(metrics, /crossfold_http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/documents\/:documentId"\} 1/);
  assert.doesNotMatch(metrics, /9f6b753c/);
});
