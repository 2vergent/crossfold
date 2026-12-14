# Data Generation Scale Check

Date: 2026-12-14

Status: completed local scale check; not a performance benchmark.

## Objective

Verify that the existing generator can load and repeat a dataset larger than the initial baseline, then check persisted counts and allocation relationships.

## Environment and procedure

- Node.js 22.15.1; pnpm 11.25.0; PostgreSQL 18.7 Alpine.
- Local Docker Compose database `crossfold` on `localhost:5433`.
- Unit tests: 6 passed. PostgreSQL integration tests: 3 passed against `crossfold_test` before loading.
- Dataset: seed `scale-10k`, 10,000 employees, 15,000 assets, 15,000 active allocations, batch size 500.
- Ran the same command twice:

```powershell
pnpm data:seed -- --seed scale-10k --employees 10000 --assets 15000 --batch-size 500
```

## First load

```json
{
  "seed": "scale-10k",
  "counts": {
    "employees": 10000,
    "assets": 15000,
    "allocations": 15000
  },
  "elapsedMilliseconds": 2698.7,
  "rowsPerSecond": 14822,
  "storage": {
    "beforeBytes": 327680,
    "afterBytes": 11288576,
    "changeBytes": 10960896
  }
}
```

## Repeat load

```json
{
  "seed": "scale-10k",
  "counts": {
    "employees": 10000,
    "assets": 15000,
    "allocations": 15000
  },
  "elapsedMilliseconds": 1473.08,
  "rowsPerSecond": 27154,
  "storage": {
    "beforeBytes": 11288576,
    "afterBytes": 11288576,
    "changeBytes": 0
  }
}
```

## Persisted integrity check

A read-only query against `crossfold` returned:

| Employees | Assets | Allocations | Invalid or returned allocations | Active allocation violations |
|---:|---:|---:|---:|---:|
| 10,000 | 15,000 | 15,000 | 0 | 0 |

The invalid count checks that each generated asset's allocation points to a generated employee and remains active. The violation count checks for more than one active allocation per generated asset.

## Interpretation and limits

The larger run and exact-seed rerun completed, the row counts remained stable, and the rerun added no table storage. This confirms repeatability and referential integrity at this scale for the local schema. The second run was faster, but cache state and other machine conditions were not controlled; do not treat the difference as a throughput improvement. The storage values include indexes and associated table storage, and depend on PostgreSQL page allocation.
