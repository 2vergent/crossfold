# Initial Data Generation Baseline

Date: 2026-12-14

Status: initial local baseline; not a performance benchmark.

## Objective

Load a small, repeatable relational dataset through the new generator and record its wall time, row throughput, and PostgreSQL table storage change.

## Environment and procedure

- Node.js 22.15.1; pnpm 11.25.0.
- PostgreSQL 18.7 Alpine through the local Docker Compose service.
- Local development database configured by `.env`.
- Command: `pnpm data:seed -- --seed local-demo` (default counts and batch size).
- The report's storage total uses `pg_total_relation_size` for `employees`, `assets`, `asset_allocations`, and `audit_events`; it includes indexes and associated storage.

## Result

The load processed 100 employees, 150 assets, and 150 active allocations in 57.89 ms at 6,910 rows/second. The four lifecycle tables grew by 212,992 bytes, from 114,688 to 327,680 bytes.

Raw command output:

```json
{
  "seed": "local-demo",
  "counts": {
    "employees": 100,
    "assets": 150,
    "allocations": 150
  },
  "elapsedMilliseconds": 57.89,
  "rowsPerSecond": 6910,
  "storage": {
    "beforeBytes": 114688,
    "afterBytes": 327680,
    "changeBytes": 212992
  }
}
```

## Interpretation and limits

This confirms the generator can create and report a small dataset against the local schema. It is one local run, not a stable throughput estimate. It does not separate generation, network, transaction, or index costs, and the storage delta depends on the database's prior contents and PostgreSQL page allocation. Use repeated runs at larger scales and record the database state before drawing performance conclusions.
