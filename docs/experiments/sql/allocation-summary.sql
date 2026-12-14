\set ON_ERROR_STOP on

EXPLAIN (ANALYZE, BUFFERS)
SELECT asset.category,
       count(DISTINCT asset.id) AS asset_count,
       count(allocation.id) AS allocation_count,
       count(allocation.id) FILTER (WHERE allocation.returned_at IS NULL) AS active_allocations,
       count(allocation.id) FILTER (WHERE allocation.returned_at IS NOT NULL) AS returned_allocations,
       count(DISTINCT allocation.employee_id) FILTER (WHERE allocation.returned_at IS NULL)
         AS active_employees
FROM assets asset
LEFT JOIN asset_allocations allocation ON allocation.asset_id = asset.id
GROUP BY asset.category
ORDER BY asset.category;

SELECT asset.category,
       count(DISTINCT asset.id) AS asset_count,
       count(allocation.id) AS allocation_count,
       count(allocation.id) FILTER (WHERE allocation.returned_at IS NULL) AS active_allocations,
       count(allocation.id) FILTER (WHERE allocation.returned_at IS NOT NULL) AS returned_allocations,
       count(DISTINCT allocation.employee_id) FILTER (WHERE allocation.returned_at IS NULL)
         AS active_employees
FROM assets asset
LEFT JOIN asset_allocations allocation ON allocation.asset_id = asset.id
GROUP BY asset.category
ORDER BY asset.category;
