\set ON_ERROR_STOP on

-- Compare the selective employee read with the normal plan and a forced scan.
BEGIN;
\echo 'Employee active assets: existing indexes enabled'
EXPLAIN (ANALYZE, BUFFERS)
SELECT a.id AS "assetId", a.asset_tag AS "assetTag", a.name, a.category,
       aa.id AS "allocationId", aa.allocated_at AS "allocatedAt"
FROM asset_allocations aa
JOIN assets a ON a.id = aa.asset_id
WHERE aa.employee_id = '42163b53-9cf0-53a0-9e25-cbca10457cd3'
  AND aa.returned_at IS NULL
ORDER BY aa.allocated_at DESC;

SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
\echo 'Employee active assets: index and bitmap scans disabled'
EXPLAIN (ANALYZE, BUFFERS)
SELECT a.id AS "assetId", a.asset_tag AS "assetTag", a.name, a.category,
       aa.id AS "allocationId", aa.allocated_at AS "allocatedAt"
FROM asset_allocations aa
JOIN assets a ON a.id = aa.asset_id
WHERE aa.employee_id = '42163b53-9cf0-53a0-9e25-cbca10457cd3'
  AND aa.returned_at IS NULL
ORDER BY aa.allocated_at DESC;
ROLLBACK;

-- Add 1000 returned rows for one asset in a transaction to exercise its history path.
BEGIN;
INSERT INTO asset_allocations (asset_id, employee_id, allocated_at, returned_at)
SELECT asset.id,
       employee.id,
       TIMESTAMPTZ '2010-01-01 00:00:00+00' + sample.number * INTERVAL '1 day',
       TIMESTAMPTZ '2010-01-01 00:00:00+00' + sample.number * INTERVAL '1 day' + INTERVAL '8 hours'
FROM generate_series(1, 1000) AS sample(number)
CROSS JOIN assets asset
CROSS JOIN employees employee
WHERE asset.asset_tag = 'GEN-SCALE-10K-A-000001'
  AND employee.employee_number = 'GEN-SCALE-10K-E-000001';
ANALYZE asset_allocations;

\echo 'Long asset history: existing history index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT aa.id, aa.employee_id AS "employeeId", e.employee_number AS "employeeNumber",
       aa.allocated_at AS "allocatedAt", aa.returned_at AS "returnedAt"
FROM asset_allocations aa
JOIN employees e ON e.id = aa.employee_id
WHERE aa.asset_id = '30b6ca95-d4fa-54aa-93ca-e540a3d0f3ec'
ORDER BY aa.allocated_at DESC;

SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
\echo 'Long asset history: index and bitmap scans disabled'
EXPLAIN (ANALYZE, BUFFERS)
SELECT aa.id, aa.employee_id AS "employeeId", e.employee_number AS "employeeNumber",
       aa.allocated_at AS "allocatedAt", aa.returned_at AS "returnedAt"
FROM asset_allocations aa
JOIN employees e ON e.id = aa.employee_id
WHERE aa.asset_id = '30b6ca95-d4fa-54aa-93ca-e540a3d0f3ec'
ORDER BY aa.allocated_at DESC;

SET LOCAL enable_seqscan = off;
SET LOCAL enable_indexscan = on;
SET LOCAL enable_bitmapscan = off;
\echo 'Long asset history: forced ordered index scan'
EXPLAIN (ANALYZE, BUFFERS)
SELECT aa.id, aa.employee_id AS "employeeId", e.employee_number AS "employeeNumber",
       aa.allocated_at AS "allocatedAt", aa.returned_at AS "returnedAt"
FROM asset_allocations aa
JOIN employees e ON e.id = aa.employee_id
WHERE aa.asset_id = '30b6ca95-d4fa-54aa-93ca-e540a3d0f3ec'
ORDER BY aa.allocated_at DESC;
ROLLBACK;
