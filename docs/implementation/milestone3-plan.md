# Milestone 3: Database Experiments Plan

Status: complete.

## Goal

Complete the database experiment roadmap with reproducible evidence: query plans and statement statistics, scan/index comparisons, pagination, pool concurrency, a first analytical report, a partitioning decision, and resource observations.

## Audit and guardrails

- Existing evidence: data generation is repeatable through 10k employees / 15k assets / 15k allocations; two point-read plans and their ten raw captures are documented.
- Live state: local PostgreSQL 18.7, 10,100 employees, 15,150 assets, 15,150 allocations. The local database contains synthetic data only.
- Existing indexes: employee active allocations `(employee_id, allocated_at DESC) WHERE returned_at IS NULL`; asset history `(asset_id, allocated_at DESC)`; primary keys on all entity IDs.
- The API pool is fixed at 10. Employee/asset list routes use `LIMIT 100` without pagination. No analytical query or database benchmark harness exists.
- `pg_stat_statements` is available but not installed; `shared_preload_libraries` is empty. Compose uses a named persistent volume.
- Never remove/replace existing indexes or truncate development data. Run large temporary history fixtures and candidate indexes against `crossfold_test` in transactions, then roll them back; the final guarded integration run clears that dedicated database. Only enable the already available statistics extension in local Compose and the local `crossfold` database.
- Keep performance conclusions scoped to this one local PostgreSQL instance and synthetic workload. Avoid adding permanent indexes or pagination API behavior unless measurements justify a separate implementation plan.

## Scope decisions

- Keep the existing query baseline and raw plan report as the first completed experiment.
- Enable `pg_stat_statements` in local Compose, install it in the local development database, and use it to record benchmark statements. Keep extension installation out of application migrations.
- Compare existing selective indexes with forced sequential scans. For employee pagination, compare offset and keyset queries before and after a candidate order index that exists only inside a rolled-back transaction.
- Exercise long asset history with transaction-local returned allocation rows in `crossfold_test`, then roll those rows back. Do not expand the production seed generator only to support a benchmark fixture.
- Add a small TypeScript pool benchmark using the existing `pg` dependency. Test option validation and latency summaries before implementing it. Keep it outside production `src`.
- Use existing data for an analytical allocation summary. Evaluate partitioning and record a no-partition decision if the current row count and integrity constraints do not justify it.

## Ordered task list

### 1. Statement statistics

- [x] Test the Compose configuration change with `docker compose config`.
- [x] Configure `pg_stat_statements` as a PostgreSQL preload library; recreate the local DB container without deleting its volume.
- [x] Install the extension in local `crossfold`, confirm existing seeded data remains, and verify a sample statement is recorded.

### 2. Query and index experiments

- [x] Preserve the existing selective read baseline and raw plans.
- [x] Capture indexed versus forced sequential plans for both selective reads.
- [x] Create a rollback-only history fixture, compare the history index with a forced sequential scan, then roll back the fixture.
- [x] Compare first, middle, and late employee pages using offset and keyset predicates.
- [x] Measure the pagination candidate index in a transaction and roll it back; record plan, size, and write/storage trade-offs.

### 3. Concurrency and pool measurement

- [x] Add failing unit tests first for benchmark option validation, matrix bounds, and percentile summaries.
- [x] Implement the small `pg`-based pool benchmark in an experiment-only directory and expose a workspace command.
- [x] Run the fixed matrix three times with 1,000 operations per case; collect client latency/throughput and server statement statistics.
- [x] Record the pool's configured maximum (10) as the application default and discuss the measured trade-offs without changing it.

### 4. Analytics, partitioning, and resources

- [x] Add a reproducible PostgreSQL allocation summary query and capture its result and plan.
- [x] Measure table/index sizes, database counters, and local PostgreSQL container CPU/memory after experiments.
- [x] Evaluate partitioning against row count, query patterns, and uniqueness requirements; implement none unless the evidence justifies it.

### 5. Completion and review

- [x] Run unit tests, guarded PostgreSQL integration tests, production builds, and SQL/Compose validation.
- [x] Record raw outputs, settings, procedure, interpretation, and limitations in experiment reports.
- [x] Review all changes and confirm temporary indexes/fixture rows are gone, local seeded rows remain, and no unrelated artifacts were added.

## Acceptance criteria

- `pg_stat_statements` records repeatable benchmark statements in the local database, and its setup can be reproduced from the repository instructions.
- Index versus scan and offset versus keyset comparisons include actual plans and measured conditions; temporary database objects/rows do not remain.
- The pool benchmark has tested input/summary logic and reports its workload, pool cap, concurrency, latency, throughput, and errors.
- At least one useful analytical summary is reproducible from committed SQL.
- Partitioning is implemented only if a measured case justifies it; otherwise the report records why it stays deferred.
- Reports include resource observations and clearly separate measured facts from interpretations.
- Existing integration tests remain safely scoped to `crossfold_test`.
