# Database Query Plan Baseline

Date: 2026-12-14

Status: completed local baseline; no schema changes.

## Objective

Inspect the planner's choices for the API's employee active-asset and asset-history reads against the existing 10k/15k dataset.

## Environment and setup

- PostgreSQL 18.7 Alpine in the local Compose database `crossfold`.
- Table estimates after loading: 10,100 employees, 15,150 assets, 15,150 allocations.
- Planner statistics were refreshed with `ANALYZE employees; ANALYZE assets; ANALYZE asset_allocations;` at 2026-12-14 15:17:45 UTC.
- `pg_stat_statements` is available in the server package but not installed in the database; `shared_preload_libraries` is empty. It was not enabled for this baseline.
- Fixed parameters: employee `GEN-SCALE-10K-E-000001`, ID `42163b53-9cf0-53a0-9e25-cbca10457cd3`; asset `GEN-SCALE-10K-A-000001`, ID `30b6ca95-d4fa-54aa-93ca-e540a3d0f3ec`.
- Five `EXPLAIN (ANALYZE, BUFFERS)` runs per query were captured in one local session. All reported shared buffers as hits; none reported disk reads.

## Queries

These match the main SELECT statements in the API routes. The employee route's separate employee-existence lookup is not included.

```sql
SELECT
  a.id AS "assetId",
  a.asset_tag AS "assetTag",
  a.name,
  a.category,
  aa.id AS "allocationId",
  aa.allocated_at AS "allocatedAt"
FROM asset_allocations aa
JOIN assets a ON a.id = aa.asset_id
WHERE aa.employee_id = '42163b53-9cf0-53a0-9e25-cbca10457cd3'
  AND aa.returned_at IS NULL
ORDER BY aa.allocated_at DESC;
```

```sql
SELECT
  aa.id,
  aa.employee_id AS "employeeId",
  e.employee_number AS "employeeNumber",
  aa.allocated_at AS "allocatedAt",
  aa.returned_at AS "returnedAt"
FROM asset_allocations aa
JOIN employees e ON e.id = aa.employee_id
WHERE aa.asset_id = '30b6ca95-d4fa-54aa-93ca-e540a3d0f3ec'
ORDER BY aa.allocated_at DESC;
```

## Results

| Query | Actual rows | Existing allocation index | Execution times (ms), runs 1–5 | Median | Execution buffers |
|---|---:|---|---|---:|---|
| Employee active assets | 2 | `asset_allocations_employee_active` | 0.141, 0.109, 0.098, 0.114, 0.159 | 0.114 ms | 10 shared hits per run |
| Asset allocation history | 1 | `asset_allocations_asset_history` | 0.113, 0.161, 0.119, 0.109, 0.116 | 0.116 ms | 6 shared hits per run |

The planner used a nested loop for each query. Each allocation scan used its matching index, and the joined row used the primary-key index on `assets` or `employees`. Neither plan had a separate sort node, consistent with the indexes supplying rows in allocation-time order. Estimated allocation rows were 1 for each query; the employee query returned 2.

The full ten plans, including planning times and buffer details, are in [the raw plan capture](results/database-query-baseline-plans.txt).

## Interpretation and limits

The current indexes support both single-entity reads at this data size, so this baseline gives no evidence to add another index. These were warm, local, single-parameter reads; execution time excludes network and API overhead. The selected asset has only one history row, so this does not test a long allocation history. The next useful database workload should increase history cardinality before comparing history-index designs. `pg_stat_statements` needs a separate decision about startup configuration and should not be enabled just to complete this baseline.
