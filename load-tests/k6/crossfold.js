import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = __ENV.BASE_URL || 'http://localhost:3000';
const isSpike = __ENV.PROFILE === 'spike';

const readScenario = isSpike
  ? {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 8,
      maxVUs: 30,
      stages: [
        { target: 5, duration: '15s' },
        { target: 12, duration: '15s' },
        { target: 2, duration: '15s' }
      ]
    }
  : {
      executor: 'constant-arrival-rate',
      rate: 3,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 5,
      maxVUs: 20
    };

const documentScenario = {
  executor: 'constant-arrival-rate',
  rate: isSpike ? 2 : 1,
  timeUnit: '1s',
  duration: isSpike ? '45s' : '30s',
  preAllocatedVUs: 4,
  maxVUs: 15
};

export const options = {
  scenarios: {
    employee_asset_reads: { ...readScenario, exec: 'readApi' },
    document_uploads: { ...documentScenario, exec: 'uploadAndProcessDocument' }
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{flow:read}': ['p(95)<500'],
    'http_req_duration{flow:document-upload}': ['p(95)<1000'],
    dropped_iterations: ['count<5']
  }
};

export function readApi() {
  const responses = [
    http.get(`${baseUrl}/health`, { tags: { flow: 'read' } }),
    http.get(`${baseUrl}/api/v1/employees`, { tags: { flow: 'read' } }),
    http.get(`${baseUrl}/api/v1/assets`, { tags: { flow: 'read' } })
  ];
  for (const response of responses) {
    check(response, { 'read request returned 200': (item) => item.status === 200 });
  }
}

export function uploadAndProcessDocument() {
  const content = `Crossfold simulation traffic keeps document processing searchable. Load iteration ${__VU}-${__ITER}.`;
  const upload = http.post(
    `${baseUrl}/api/v1/documents`,
    { file: http.file(content, `load-${__VU}-${__ITER}.txt`, 'text/plain') },
    { tags: { flow: 'document-upload' } }
  );
  const uploadAccepted = check(upload, { 'document upload accepted': (response) => response.status === 202 });
  if (!uploadAccepted) {
    return;
  }

  const documentId = upload.json('id');
  if (typeof documentId !== 'string') {
    return;
  }

  let status = 'queued';
  for (let attempt = 0; attempt < 20 && status !== 'processed' && status !== 'failed'; attempt += 1) {
    sleep(0.25);
    const response = http.get(`${baseUrl}/api/v1/documents/${documentId}`, {
      tags: { flow: 'document-status' }
    });
    if (!check(response, { 'document status returned 200': (item) => item.status === 200 })) {
      return;
    }
    status = response.json('status');
  }

  check(status, { 'document completed processing': (value) => value === 'processed' });
  const search = http.get(`${baseUrl}/api/v1/documents?q=simulation%20traffic`, {
    tags: { flow: 'document-search' }
  });
  check(search, { 'document search returned 200': (response) => response.status === 200 });
}
