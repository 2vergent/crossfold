# Milestones 4 and 5: Local workflow and traffic results

Run date: 2026-12-17 (Asia/Kolkata)

## Workload and environment

- Local Windows development machine, Intel Core i5-9300H (4 cores / 8 logical processors).
- Docker Desktop containers shared a 7.683 GiB memory limit. PostgreSQL, RabbitMQ, Garage, Prometheus, and Grafana were running locally; API and worker ran as local Node processes.
- Seeded `crossfold_load_test` with 100 employees and 150 assets/active allocations. The load database is isolated from `crossfold` and `crossfold_test`.
- Images: PostgreSQL 18.7 Alpine, RabbitMQ 4.4.2 management Alpine, Garage 2.6.0, Prometheus 3.17.0, Grafana 13.3.3, and k6 1.8.3.
- The baseline ran 30 seconds at 3 read iterations/second plus 1 document-upload iteration/second. The spike ran 45 seconds with read arrival rate ramping 2→5→12→2 iterations/second and 2 document uploads/second. Each document iteration uploaded a small text file, polled status, and searched.

## Results

| Profile | HTTP requests | k6 checks | Failed requests | Dropped iterations | Read p95 | Upload p95 |
|---|---:|---:|---:|---:|---:|---:|
| Baseline | 413 | 444 / 444 passed | 0.00% | 0 | 8.79 ms | 24.27 ms |
| Ramp/spike | 1,271 | 1,362 / 1,362 passed | 0.00% | 0 | 10.67 ms | 19.87 ms |

The baseline completed 122 iterations and the spike completed 376. All upload, status, search, health, employee, and asset checks passed. The corresponding load-test documents completed processing. Prometheus reported the API, worker, and RabbitMQ scrape targets healthy (`up = 1`); after the runs, the outbox and all three document queues were empty.

PostgreSQL `pg_stat_statements` showed 376 employee-list reads averaging 0.207 ms and 376 asset-list reads averaging 0.500 ms. Across the baseline, spike, and two recovery uploads, the 124 document inserts averaged 0.341 ms and 124 processing updates averaged 0.331 ms. These are database execution times and exclude API, broker, and object-storage time; they align with the low application p95 values but do not explain the full end-to-end request latency. Statistics were read before the final load-data reset.

## Recovery checks

- Stopped RabbitMQ, uploaded a document, and confirmed the API returned `202` while one outbox event remained unpublished. After RabbitMQ restarted, the event was confirmed, the worker processed the document, and the pending outbox count returned to zero.
- Stopped the worker with one document waiting in the durable processing queue. Starting the worker again processed it and drained the queue.
- Unit and integration coverage verifies duplicate delivery/idempotency, transient retry, terminal failure/dead-letter behavior, and stale deliveries after a load/test row has been removed.

## Limits

These short, single-machine runs are local regression checks, not capacity estimates. They use tiny text bodies, a small seeded database, one API process, one worker with prefetch 1, one RabbitMQ node, and Garage's single-node development mode. They do not model production network latency, large uploads, concurrent users, multi-node failures, sustained soak, authentication, or a production storage service. Re-run on the intended deployment shape before setting service capacity targets.

After recording the measurements, `pnpm db:load-test:prepare` reset only document-processing rows and stored objects in `crossfold_load_test`, leaving the seeded 100/150 lifecycle dataset ready for the next run.
