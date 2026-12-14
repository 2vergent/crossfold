# Deterministic Data Generation Plan

Status: implementation complete for the first repeatable dataset pass.

## Goal

Generate repeatable synthetic employees, assets, and active allocations in PostgreSQL so the next milestone can use a known workload. Report the elapsed time, row throughput, and table storage before and after loading.

## Audit findings and scope

- The live schema is `employees`, `assets`, `asset_allocations`, and `audit_events` in `apps/work-management-api/src/db/migrations/001_initial.sql`.
- Employee and asset identifiers are unique; one active allocation per asset is enforced by a partial unique index.
- The API already owns `pg` configuration and transaction helpers. The generator belongs in that app and needs no new dependency or schema migration.
- `crossfold-master.md` Milestone 2 asks for deterministic generation, batched loading, measured storage, referential integrity, duration, and throughput.
- The conceptual database design is explicitly a draft; this slice will not implement departments, models, vendors, or other absent entities.
- The existing integration test runner confines destructive cleanup to a database whose name ends in `_test`. Generator integration coverage will use the same guard and test database.

## V1 decisions

- Add a CLI at the API app with explicit `--seed`, `--employees`, `--assets`, and `--batch-size` arguments.
- Default counts will make a small local dataset useful without an expensive load. Reject malformed values and reject assets when employee count is zero.
- Derive stable UUIDs and synthetic identifiers from the seed and row number. Re-running the same seed reuses existing rows without overwriting later lifecycle changes or deleting data.
- Generate active allocations for assets, assigning employees deterministically. This exercises the real relationship and unique constraint. Do not fabricate audit events outside the lifecycle API in this first pass.
- Insert employees and assets in bounded batches; insert allocation batches in the same transaction as their assets. Keep one transaction for one invocation so failures roll back the dataset.
- Measure table bytes for the four live tables before and after. Print a concise JSON report with counts, elapsed milliseconds, rows per second, and storage bytes.
- Keep generation functions pure and persistence/CLI code separate enough to debug without framework abstractions.

## Ordered task list

### 1. Lock the contract

- [x] Audit current schema, package scripts, database helpers, roadmap, and test safety behavior.
- [x] Record scope, CLI contract, repeat-run semantics, transaction behavior, and report fields here.

### 2. Test deterministic generation first

- [x] Add unit tests for stable output for a seed, different output across seeds, valid synthetic fields, stable identifiers, and invalid inputs.
- [x] Add a pure generator that satisfies those tests without database access.

### 3. Test persistence first

- [x] Add test-database integration coverage for batched inserts, active allocation relationships, re-running the same seed, persisted counts, and transaction rollback.
- [x] Add the loader with a single transaction and bounded batches; use existing schema constraints as integrity checks.
- [x] Measure storage and duration and return a typed report.

### 4. Add and verify the CLI

- [x] Parse and validate the documented options; fail with actionable messages.
- [x] Add the workspace command and concise run instructions.
- [x] Run unit tests, PostgreSQL integration tests against the dedicated test database, and production builds.
- [x] Review changed files for unused abstractions, stale docs, and untracked generated artifacts.

The initial local run is recorded in [the data generation baseline](../experiments/data-generation-baseline.md).

## Acceptance criteria

- Identical seed and counts produce identical IDs and fields; repeated loading does not create duplicates.
- Different seeds produce distinct generated identifiers.
- All generated rows fit the existing schema and every allocation references one generated employee and asset.
- No asset receives more than one active allocation.
- Batch size bounds each insert and a failed invocation rolls back its writes.
- The report includes the run configuration, generated row counts, elapsed time, row throughput, and before/after table storage. Counts describe rows processed, including rows reused on a rerun.
- Tests never truncate or write to a database that does not end in `_test`.

## Deferred

- Returned allocation histories, audit event fabrication, CSV export, configurable distributions, parallel loading, and millions-row tuning.
- Storage baselines and query benchmarks beyond the per-run table-size delta.
- New domain tables or schema changes.
