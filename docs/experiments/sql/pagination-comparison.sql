\set ON_ERROR_STOP on

BEGIN;

SELECT created_at AS cursor_time, employee_number AS cursor_number
FROM employees
ORDER BY created_at DESC, employee_number ASC
OFFSET 4999 LIMIT 1
\gset middle_

SELECT created_at AS cursor_time, employee_number AS cursor_number
FROM employees
ORDER BY created_at DESC, employee_number ASC
OFFSET 9899 LIMIT 1
\gset late_

\echo 'Employees first page: offset, no candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 0;

\echo 'Employees middle page: offset 5000, no candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 5000;

\echo 'Employees middle page: keyset after cursor offset 4999, no candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
WHERE created_at < :'middle_cursor_time'::timestamptz
   OR (created_at = :'middle_cursor_time'::timestamptz
       AND employee_number > :'middle_cursor_number')
ORDER BY created_at DESC, employee_number ASC
LIMIT 100;

\echo 'Employees late page: offset 9900, no candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 9900;

\echo 'Employees late page: keyset after cursor offset 9899, no candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
WHERE created_at < :'late_cursor_time'::timestamptz
   OR (created_at = :'late_cursor_time'::timestamptz
       AND employee_number > :'late_cursor_number')
ORDER BY created_at DESC, employee_number ASC
LIMIT 100;

CREATE INDEX employees_created_at_employee_number_experiment_idx
  ON employees (created_at DESC, employee_number ASC);
ANALYZE employees;
SELECT pg_relation_size('employees_created_at_employee_number_experiment_idx') AS candidate_index_bytes;

\echo 'Employees first page: offset, candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 0;

\echo 'Employees middle page: offset 5000, candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 5000;

\echo 'Employees middle page: keyset after cursor offset 4999, candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
WHERE created_at < :'middle_cursor_time'::timestamptz
   OR (created_at = :'middle_cursor_time'::timestamptz
       AND employee_number > :'middle_cursor_number')
ORDER BY created_at DESC, employee_number ASC
LIMIT 100;

\echo 'Employees late page: offset 9900, candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
ORDER BY created_at DESC, employee_number ASC
LIMIT 100 OFFSET 9900;

\echo 'Employees late page: keyset after cursor offset 9899, candidate index'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, employee_number, first_name, last_name, email, created_at
FROM employees
WHERE created_at < :'late_cursor_time'::timestamptz
   OR (created_at = :'late_cursor_time'::timestamptz
       AND employee_number > :'late_cursor_number')
ORDER BY created_at DESC, employee_number ASC
LIMIT 100;

ROLLBACK;
