# Database Query Baseline Plan

Status: complete.

## Goal

Record a reproducible PostgreSQL plan and execution baseline for two existing lifecycle reads against the local 10k/15k dataset. Use the evidence to choose later index and query experiments.

## Audit findings

- The API SQL is in `apps/work-management-api/src/modules/asset-management/assets.ts`.
- Employee active assets filters `asset_allocations` by `employee_id` and `returned_at IS NULL`, joins `assets`, and orders by `allocated_at DESC`. The schema has `asset_allocations_employee_active (employee_id, allocated_at DESC) WHERE returned_at IS NULL`.
- Asset history filters by `asset_id`, joins `employees`, and orders by `allocated_at DESC`. The schema has `asset_allocations_asset_history (asset_id, allocated_at DESC)`.
- Current local data is PostgreSQL 18.7 with 10,100 employees, 15,150 assets, and 15,150 allocations. The 10k/15k rows use the stable `scale-10k` seed.
- Existing production code and schema already express both query patterns. This slice is measurement and documentation only: no index, query, migration, or dependency changes.
- `EXPLAIN (ANALYZE, BUFFERS)` executes the SELECT. `ANALYZE` refreshes planner statistics before measurements; it does not alter application rows or schema.

## Run contract

- Select one employee and one asset from `scale-10k` using their generated business identifiers; record the resulting UUIDs in the report.
- Refresh planner statistics for `employees`, `assets`, and `asset_allocations` once before the runs.
- Run each exact route SELECT five times with `EXPLAIN (ANALYZE, BUFFERS)` against fixed UUIDs. Preserve every plan, including shared buffer hits/reads, actual rows, and execution time.
- Run both queries in one quiet local session and change no schema or configuration between them.
- Check whether `pg_stat_statements` is already available, but do not enable extensions or alter PostgreSQL startup configuration in this baseline.
- Interpret this as a local single-dataset baseline. Do not make a general performance claim from five runs.

## Ordered task list

### 1. Preflight and query selection

- [x] Audit the actual API SQL, migration indexes, and live database size.
- [x] Fix the workload to generated employee 1 and generated asset 1 under `scale-10k`.
- [x] Check planner statistics and `pg_stat_statements` availability.
- [x] Run the existing unit and guarded integration suites before measurement.

### 2. Capture the baseline

- [x] Refresh statistics for the three queried tables.
- [x] Capture five plans for employee active assets.
- [x] Capture five plans for asset allocation history.
- [x] Record the query IDs and plan summaries without changing code or indexes.

### 3. Report and review

- [x] Record raw plans, per-run execution time, buffer counts, index usage, environment, and limitations in an experiment report.
- [x] Review the diff for unintended code, schema, or generated database artifacts.

Results: [database query plan baseline](../experiments/database-query-baseline.md), with [raw plans](../experiments/results/database-query-baseline-plans.txt).

## Acceptance criteria

- The linked raw capture contains all ten plans, and the report identifies whether each existing index was used.
- Query predicates, joins, and ordering match the API route SQL.
- Statistics refresh and extension availability are recorded.
- No application rows, schema objects, indexes, or PostgreSQL configuration are changed by the experiment.
- The report separates observed measurements from interpretation and proposes a next experiment only where the plans justify one.
