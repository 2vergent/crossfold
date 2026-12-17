# Milestones 4 and 5: Document Processing and Traffic Simulation

Status: complete (2026-12-17).

## Goal

Deliver one observable asynchronous document workflow and a repeatable local workload for it and the existing employee/asset API. Keep local infrastructure runnable from Docker Compose, keep application processes runnable with pnpm, and make failure behavior inspectable.

## Audit findings

- Milestones 0–3 are recorded as complete. The current deployable is a Fastify API with PostgreSQL, migrations, synthetic employee/asset data, and lifecycle integration tests.
- There is no document schema, object-storage client, message broker client, worker process, outbox, metrics endpoint, k6 workload, Prometheus configuration, or Grafana dashboard.
- The API currently owns a module-level PostgreSQL pool and the integration harness assumes PostgreSQL is the only external service. Existing integration tests are guarded by a `_test` database name.
- Local Compose currently starts PostgreSQL only. The blueprint calls for application and worker processes to remain locally runnable; containerizing them belongs to Milestone 7.
- Current Git tree is clean at `cf11db1` before this plan was added.

## Architecture and scope decisions

1. Keep the existing API as the document upload/status/search boundary and add a separate TypeScript worker process in the same workspace package.
2. Store document bytes through the AWS S3 SDK against a local S3-compatible service. Select Garage for this single-node local learning setup after comparison: it publishes a pinned Docker image and documents an automatic single-node/default-bucket mode. MinIO requires maintaining a locally built image in the current distribution model; a filesystem-only adapter would not exercise S3 behavior. Garage's single-node mode is explicitly development-only and has no redundancy. Record the choice in an ADR and revisit for any production use.
3. Accept bounded `text/plain` documents, stream uploads to object storage, compute SHA-256 and byte length while streaming, and process the content deterministically. Processing stores word/character metadata, a short preview, and searchable text. Reject unsupported media types and files above the configured limit. This keeps parsing safe and dependency-light while exercising upload streaming, async work, retry, indexing, and status behavior.
4. Write the document row and a processing event to PostgreSQL in one transaction after object upload; dispatch pending outbox events to a durable RabbitMQ queue using publisher confirms. If the database transaction fails, delete the uploaded object as compensation. The worker uses manual acknowledgements and idempotent database state transitions.
5. Use a bounded retry delay and a finite attempt count, then persist terminal failure and route the final message to a durable dead-letter queue. Keep worker prefetch small and expose queue depth through RabbitMQ's Prometheus plugin.
6. Extend the existing React screen with a small document upload, processing status, search, and preview section so the end-to-end workflow is visible without IDs being copied manually.
7. Add low-cardinality HTTP and worker Prometheus metrics, scrape the locally run API and worker from a Compose Prometheus service, and provide one provisioned Grafana dashboard. Keep authentication, Kubernetes, distributed load generation, traces, and advanced document formats outside these two milestones.
8. Use k6 arrival-rate executors for a read-heavy API baseline and document upload/status workflow, then a short ramp/spike profile. Run against a dedicated `crossfold_load_test` database so benchmark writes never pollute the normal development data or the integration-test database. Record the tested workload, machine/container conditions, results, and limits; do not claim a universal capacity target.

## Ordered task list

### 1. Lock acceptance criteria and storage decision

- [x] Record this audited plan before implementation and keep its task list current.
- [x] Add an ADR for the local object-storage choice and its single-node durability limit.
- [x] Pin container images and document local secrets, ports, startup, and safe shutdown behavior.

### 2. Document data model and API, test first

- [x] Add failing unit/integration cases for file validation, checksum/metadata extraction, status transitions, search, retry state, and outbox behavior.
- [x] Add a migration for documents, processing attempts, searchable content, and an indexed transactional outbox.
- [x] Implement a streaming `text/plain` upload route with strict size/type limits and S3 multipart upload support.
- [x] Implement document status/detail, search, and preview retrieval routes with clear validation and error mapping.
- [x] Ensure object/database partial failures are compensated or safely retried and integration tests never touch non-`_test` databases.

### 3. RabbitMQ and worker, test first

- [x] Add broker publishing tests for confirms, routing, retry metadata, and failure behavior.
- [x] Add an outbox dispatcher using row locks/`SKIP LOCKED`; mark rows sent only after broker confirmation.
- [x] Add a separate worker command, durable topology, manual acknowledgements, bounded prefetch, and graceful shutdown.
- [x] Process documents idempotently; persist attempt history, extracted metadata, preview, searchable text, and terminal status.
- [x] Retry transient processing failures with delay, then persist failure and dead-letter the exhausted message.
- [x] Verify recovery from duplicate delivery, worker restart, broker restart, and a permanently invalid document in isolated integration runs.

### 4. Demonstrate the workflow in the web app

- [x] Add tests for new API response shapes where the existing testing setup supports them.
- [x] Add document upload, searchable list, processing state, and preview controls with loading/empty/error states.
- [x] Keep the UI small and use the existing typed API client and styling conventions.

### 5. Metrics and dashboards

- [x] Add failing tests for route metric labels/counters and worker success/failure metrics.
- [x] Expose `/metrics` from API and worker with bounded labels and without document names, IDs, or payloads.
- [x] Add Prometheus scrape configuration and a provisioned Grafana data source/dashboard for HTTP latency/errors, worker outcomes/duration, queue depth, and pending outbox count.
- [x] Confirm all telemetry services are local-only and Compose configuration is valid.

### 6. k6 workloads and measured report

- [x] Add a guarded load-test database setup/cleanup path and seed only the records required for the scenarios.
- [x] Implement k6 arrival-rate scenarios for existing read traffic and asynchronous document upload/status/search traffic.
- [x] Add normal baseline, ramp, and short spike profiles with checks and latency/error thresholds chosen for local regression detection.
- [x] Run the profiles locally, capture k6 summaries and matching Prometheus/database/container observations, and document limitations.
- [x] Confirm all load-test rows are isolated from development and integration databases.

### 7. Completion review

- [x] Run unit tests, guarded PostgreSQL integration tests, broker/object-store integration checks, both builds, Compose validation, and k6 smoke scenarios.
- [x] Verify retries, dead-letter behavior, outbox recovery, idempotency, and graceful shutdown from recorded evidence.
- [x] Review all files for unused dependencies, temporary artifacts, secrets, unsafe reset behavior, and misleading performance conclusions.
- [x] Update README/runbooks and mark this plan complete only after the evidence exists.

## Acceptance criteria

- A bounded text document can be streamed to S3-compatible storage, receives a checksum, and has its metadata and processing event durably recorded.
- The UI/API reports queued, processing, processed, and failed states; successful processing provides deterministic metadata, preview, and searchable text.
- Outbox dispatch survives broker outages; confirmed publishes are not lost when the dispatcher crashes; duplicate delivery does not duplicate processing results.
- Transient failures retry a finite number of times, and exhausted work appears in both persisted failure state and the dead-letter queue.
- API and worker expose useful bounded-cardinality metrics; Prometheus scrapes them and Grafana shows the documented dashboard.
- k6 uses arrival-rate executors and produces reproducible local baseline and spike measurements isolated to a dedicated database.
- Unit/integration/build/Compose/load smoke checks pass, and normal development data remains unchanged by integration or load runs.

## Deferred

- PDF/office parsing, OCR, malware scanning, presigned browser uploads, document versioning, authentication/authorization, external integrations, production object-storage durability, clustered RabbitMQ, Kubernetes, distributed k6, and OpenTelemetry traces/SLO alerting.
