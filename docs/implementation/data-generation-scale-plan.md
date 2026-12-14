# Data Generation Scale Check Plan

Status: complete.

## Goal

Demonstrate that the existing deterministic loader handles a dataset larger than the initial 100-employee / 150-asset baseline, preserves rows on repeat, and produces a referentially valid workload.

## Audit and scope

- The first measured run loaded 100 employees, 150 assets, and 150 allocations.
- The loader already supports up to 1,000,000 employees/assets, fixed batch sizes, one transaction per run, idempotent reuse, and per-run storage/time reporting.
- The integration suite covers batching, lifecycle preservation, relational consistency, and rollback in the separate `crossfold_test` database.
- The configured write target was verified as local `localhost:5433/crossfold`; the Compose database reports PostgreSQL 18.7.
- This is a controlled local scale check, not a code or schema change and not a performance benchmark. Do not truncate existing data.

## Run contract

- Seed: `scale-10k`.
- Employees: 10,000.
- Assets and active allocations: 15,000 each.
- Batch size: 500.
- Run the exact command twice. The second run should process the same row counts without duplicating rows or changing lifecycle data.
- Validate generated row counts, allocation references, active allocation state, and uniqueness using read-only SQL queries against the development database.
- Record both command reports and the validation results in the experiment report. Keep the interpretation limited to this local run.

## Ordered task list

### 1. Preflight

- [x] Audit the existing generator, first baseline, integration coverage, and milestone exit criterion.
- [x] Verify the write target is the local development database and record its PostgreSQL version.
- [x] Run unit tests and the guarded PostgreSQL integration suite before the scale load.

### 2. Load and check repeatability

- [x] Run the specified 10k/15k command once and capture the JSON output.
- [x] Run it again with the same seed and options; capture the JSON output.
- [x] Query generated counts and validate all allocations reference generated employees and assets.
- [x] Confirm every generated allocation remains active and the asset-level active-allocation invariant holds.

### 3. Record outcome

- [x] Add the raw reports, SQL validation output, environment, and limitations to a scale experiment report.
- [x] Review the final diff and confirm no generated files, database dumps, or unrelated edits were added.

Results: [data generation scale check](../experiments/data-generation-scale-check.md).

## Acceptance criteria

- Both runs report 10,000 employees, 15,000 assets, and 15,000 allocations processed.
- Database queries find exactly those unique rows for the seed after both runs.
- All generated allocation rows join to one generated employee and asset; none are returned.
- No asset has more than one active allocation.
- Both runs record elapsed time, throughput, and table storage before/after; report no speedup or scaling claim from this single environment.
- Existing local data is preserved and the integration test cleanup remains isolated to `crossfold_test`.
