# Milestone 3: Database Experiments

Date: 2026-12-14

Status: completed local experiment pass; no production index or partition changes.

## Environment and safety

- PostgreSQL 18.7 Alpine in local Docker Compose; data is synthetic.
- Development database: 10,100 employees, 15,150 assets, and 15,150 allocations.
- Query comparisons and temporary history rows ran in `crossfold_test`. The temporary fixture and candidate pagination index were inside transactions and rolled back. The final integration suite clears that database.
- The current application pool maximum is 10. The benchmark varied independent `pg` pools; it did not change the API pool configuration.
- `pg_stat_statements` was added to the local Compose preload configuration and installed in the local `crossfold` database. Extension installation is intentionally not part of application migrations.
- The pool benchmark and SQL scripts are read-only except for temporary test-database setup, transaction-local fixtures, and planner statistics refreshes.

## Query plans and scan strategies

The earlier [single-entity baseline](database-query-baseline.md) recorded five runs for each core read. The existing employee active-allocation and asset-history indexes were used.

Additional comparisons are in [the SQL script](sql/index-and-history-comparison.sql) and [raw plans](results/index-and-history-comparison.txt):

| Workload | Rows | Planner/scan choice | Execution time | Shared buffers | Observation |
|---|---:|---|---:|---:|---|
| Employee active assets, existing plan | 2 | Employee partial index + asset PK nested loop | 0.132 ms | 10 hits | Selective index plan |
| Same employee read, index and bitmap scans disabled | 2 | Sequential scans + hash join + sort | 8.158 ms | 393 hits | Forced scan was much more work at this selectivity |
| Asset history with 1,000 returned fixture rows, planner choice | 1,001 | Bitmap index/heap scan + hash join + sort | 3.727 ms | 177 hits | The planner chose a bitmap scan for this history size |
| Same history read, forced sequential scan | 1,001 | Sequential scan + hash join + sort | 6.293 ms | 320 hits | Slower than the planner's bitmap plan in this run |
| Same history read, forced ordered index scan | 1,001 | History index + employee PK nested loop | 1.885 ms | 3,026 hits | Lower observed time, but 1,001 employee lookups and many more buffer accesses |

The history comparison used synthetic returned rows inside a transaction in `crossfold_test`; its 1,000 rows were rolled back. Each history read returned those rows plus the asset's existing active allocation. These are warm local measurements from one run per strategy. The forced ordered scan's timing does not justify changing the planner or adding another index.

## Pagination and candidate index

The [pagination SQL](sql/pagination-comparison.sql) compares the employee list's first page, offset 5,000 and 9,900, and keyset pages after the corresponding cursor rows. It repeats those plans with a candidate index on `(created_at DESC, employee_number ASC)`. The index existed only inside a rolled-back transaction; it measured 516,096 bytes.

| Page | No index: offset | No index: keyset | Candidate index: offset | Candidate index: keyset |
|---|---:|---:|---:|---:|
| First | 4.273 ms | — | 0.133 ms | — |
| Middle (offset 5,000) | 5.996 ms | 2.426 ms | 3.103 ms | 2.260 ms |
| Late (offset 9,900) | 5.784 ms | 1.898 ms | 3.184 ms | 0.339 ms |

The SQL test seed gives all 10,000 employees the same `created_at`, because the loader inserts them in one transaction and PostgreSQL `now()` is fixed for that transaction. The mixed keyset predicate therefore scans 5,000 matching-time entries for the middle page, even with the candidate index. On the late page, the planner can use a bitmap OR and inspect far fewer rows. This is useful evidence for keyset pagination, but the created-time distribution is artificial and the test does not justify changing the API contract or retaining an index. The raw plans are in [the pagination capture](results/pagination-comparison.txt).

## Pool concurrency and statement statistics

The tested benchmark helper lives in `apps/work-management-api/benchmarks`. Its unit tests cover UUID/operation validation, the 16-case matrix, and percentile calculation. Run it with:

```powershell
pnpm db:benchmark:pool -- --employee-id 42163b53-9cf0-53a0-9e25-cbca10457cd3
```

Each case issues 1,000 indexed reads for that employee. Pool caps were 1, 5, 10, and 20; concurrent clients were 1, 5, 20, and 50. The matrix was run three times, resetting `pg_stat_statements` before each run. The no-argument reset used for this local-only instance clears statistics across the PostgreSQL instance; future runs should use a database-scoped reset when preserving other databases' counters matters. All 48,000 requests succeeded and each query returned two rows.

The table shows median throughput across three runs, the observed throughput range, and median p95 client latency:

| Concurrent clients | Pool 1: ops/s (range), p95 ms | Pool 5: ops/s (range), p95 ms | Pool 10: ops/s (range), p95 ms | Pool 20: ops/s (range), p95 ms |
|---:|---:|---:|---:|---:|
| 1 | 1,000 (978–1,018), 1.34 | 1,203 (1,168–1,211), 1.12 | 1,209 (1,120–1,222), 1.12 | 1,196 (1,124–1,282), 1.15 |
| 5 | 1,089 (1,043–1,106), 6.77 | 4,061 (3,899–4,182), 1.52 | 4,165 (3,704–4,328), 1.57 | 4,110 (3,955–4,165), 1.57 |
| 20 | 1,162 (1,017–1,226), 23.18 | 4,162 (3,948–4,229), 6.57 | 5,550 (4,767–5,668), 4.52 | 6,229 (6,103–6,568), 4.25 |
| 50 | 1,216 (1,210–1,234), 51.16 | 4,298 (4,137–4,307), 14.08 | 5,611 (5,358–5,716), 10.60 | 6,084 (5,992–6,429), 11.73 |

The last run's `pg_stat_statements` entry recorded 16,000 calls, 32,000 rows, 0.034724 ms mean server execution time, 64,000 shared-buffer hits, and zero shared-buffer reads. Full JSON is saved for [run 1](results/pool-benchmark.json), [run 2](results/pool-benchmark-run-2.json), and [run 3](results/pool-benchmark-run-3.json). PostgreSQL documents that reset filters can be scoped by database and query in its [function reference](https://www.postgresql.org/docs/18/pgstatstatements.html).

Larger pools increased throughput at higher concurrency in this run. At 50 clients, pool 20 had higher throughput than pool 10 but a worse median p95. The results do not show a clear reason to change the API's default pool maximum of 10; they are one synthetic indexed query on one local database.

## PostgreSQL allocation summary

The reproducible [summary SQL](sql/allocation-summary.sql) groups assets and allocation state by category. It returned 15,150 assets and allocations across four categories:

| Category | Assets | Allocation records | Active | Returned | Active employees |
|---|---:|---:|---:|---:|---:|
| Computer | 3,788 | 3,788 | 3,788 | 0 | 2,525 |
| Display | 3,788 | 3,788 | 3,788 | 0 | 2,525 |
| Mobile | 3,787 | 3,787 | 3,787 | 0 | 2,525 |
| Peripheral | 3,787 | 3,787 | 3,787 | 0 | 2,525 |

The plan used sequential scans, a hash join, sort, and group aggregate; it took 27.488 ms and hit 400 shared buffers. The [raw result and plan](results/allocation-summary.txt) are saved. This is a first PostgreSQL report, not a dashboard or an analytical workload benchmark.

## Resources and partitioning decision

After the pool runs, a `docker stats --no-stream` snapshot showed the local database container at 51.89 MiB memory and 4.31% CPU; this was an instantaneous post-run reading, not a peak. The development tables occupied:

| Table | Rows | Total table and index bytes |
|---|---:|---:|
| `employees` | 10,100 | 3,129,344 |
| `assets` | 15,150 | 3,997,696 |
| `asset_allocations` | 15,150 | 3,547,136 |
| `audit_events` | 0 | 24,576 |

Partitioning is not justified for this dataset. `asset_allocations` is 15,150 rows and about 3.55 MB with its indexes. Time partitioning would also complicate the existing global primary key and one-active-allocation-per-asset constraint: PostgreSQL requires partition keys to be included in unique/primary key constraints on partitioned tables. See the [PostgreSQL 18 partitioning limitations](https://www.postgresql.org/docs/18/ddl-partitioning.html#DDL-PARTITIONING-DECLARATIVE-LIMITATIONS). Keep the table unpartitioned until measured scale or retention requirements justify revisiting the integrity design.

## Decisions and limitations

- Keep existing lifecycle indexes; no new permanent index was justified by the measured workload.
- Keep API pagination behavior unchanged. The middle-page result depends on artificial timestamp ties; use a larger, more realistic created-time distribution for a separate cursor-design experiment.
- Keep the API pool maximum at 10 pending a representative request mix and controlled load test.
- Do not partition the current allocation table.
- `pg_stat_statements` is configured for local Compose and installed only in the local development database. The benchmark script requires that extension in whichever configured database it runs against.
- The plan comparisons are single-run local observations; the pool result repeats each matrix three times but still measures one in-memory SQL statement and does not include API/framework overhead.
