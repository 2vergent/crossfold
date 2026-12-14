import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { buildApp } from '../src/app.js';
import { createEmployee } from '../src/data/generator.js';
import { seedDataset } from '../src/data/seed-dataset.js';
import { pool } from '../src/db/pool.js';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('Integration tests require DATABASE_URL to point to a database ending in _test.');
}

const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));

if (!databaseName.endsWith('_test')) {
  throw new Error('Integration tests require DATABASE_URL to point to a database ending in _test.');
}

const app = buildApp({ logger: false });

before(async () => {
  await pool.query('TRUNCATE TABLE audit_events, asset_allocations, assets, employees RESTART IDENTITY CASCADE');
  await app.ready();
});

after(async () => {
  await pool.query('TRUNCATE TABLE audit_events, asset_allocations, assets, employees RESTART IDENTITY CASCADE');
  await app.close();
});

test('employee and asset lifecycle persists through the HTTP API', async () => {
  const invalidEmployee = await app.inject({
    method: 'POST',
    url: '/api/v1/employees',
    payload: { employeeNumber: ' ', firstName: 'Asha', lastName: 'Rao', email: 'not-an-email' }
  });
  assert.equal(invalidEmployee.statusCode, 400);

  const employeeResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/employees',
    payload: {
      employeeNumber: 'E-TEST-1001',
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'ASHA@example.test'
    }
  });
  assert.equal(employeeResponse.statusCode, 201);
  const employee = employeeResponse.json<{
    id: string;
    employeeNumber: string;
    email: string;
  }>();
  assert.equal(employee.employeeNumber, 'E-TEST-1001');
  assert.equal(employee.email, 'asha@example.test');

  const duplicateEmployee = await app.inject({
    method: 'POST',
    url: '/api/v1/employees',
    payload: {
      employeeNumber: 'E-TEST-1001',
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'asha-duplicate@example.test'
    }
  });
  assert.equal(duplicateEmployee.statusCode, 409);

  const employeeList = await app.inject({ method: 'GET', url: '/api/v1/employees' });
  assert.equal(employeeList.statusCode, 200);
  assert.ok(employeeList.json<{ employees: Array<{ id: string }> }>().employees.some((item) => item.id === employee.id));

  const duplicateEmail = await app.inject({
    method: 'POST',
    url: '/api/v1/employees',
    payload: {
      employeeNumber: 'E-TEST-1002',
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'ASHA@example.test'
    }
  });
  assert.equal(duplicateEmail.statusCode, 409);

  const missingEmployee = await app.inject({ method: 'GET', url: `/api/v1/employees/00000000-0000-4000-8000-000000000000` });
  assert.equal(missingEmployee.statusCode, 404);

  const assetResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/assets',
    payload: { assetTag: 'A-TEST-1001', name: 'Laptop', category: 'Computer', serialNumber: 'SER-TEST-1001' }
  });
  assert.equal(assetResponse.statusCode, 201);
  const asset = assetResponse.json<{ id: string; isAllocated: boolean }>();
  assert.equal(asset.isAllocated, false);

  const invalidAsset = await app.inject({
    method: 'POST',
    url: '/api/v1/assets',
    payload: { assetTag: '', name: 'Laptop', category: 'Computer' }
  });
  assert.equal(invalidAsset.statusCode, 400);

  const duplicateAsset = await app.inject({
    method: 'POST',
    url: '/api/v1/assets',
    payload: { assetTag: 'A-TEST-1001', name: 'Laptop', category: 'Computer' }
  });
  assert.equal(duplicateAsset.statusCode, 409);

  const assetList = await app.inject({ method: 'GET', url: '/api/v1/assets' });
  assert.equal(assetList.statusCode, 200);
  assert.ok(assetList.json<{ assets: Array<{ id: string }> }>().assets.some((item) => item.id === asset.id));

  const missingAsset = await app.inject({ method: 'GET', url: '/api/v1/assets/00000000-0000-4000-8000-000000000000' });
  assert.equal(missingAsset.statusCode, 404);

  const allocateMissingAsset = await app.inject({
    method: 'POST',
    url: '/api/v1/assets/00000000-0000-4000-8000-000000000000/allocations',
    payload: { employeeId: employee.id }
  });
  assert.equal(allocateMissingAsset.statusCode, 404);

  const allocateMissingEmployee = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/${asset.id}/allocations`,
    payload: { employeeId: '00000000-0000-4000-8000-000000000000' }
  });
  assert.equal(allocateMissingEmployee.statusCode, 404);

  const allocationResponse = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/${asset.id}/allocations`,
    payload: { employeeId: employee.id }
  });
  assert.equal(allocationResponse.statusCode, 201);
  const allocation = allocationResponse.json<{ id: string; assetId: string; employeeId: string; returnedAt: string | null }>();
  assert.equal(allocation.assetId, asset.id);
  assert.equal(allocation.employeeId, employee.id);
  assert.equal(allocation.returnedAt, null);

  const duplicateAllocation = await app.inject({
    method: 'POST',
    url: `/api/v1/assets/${asset.id}/allocations`,
    payload: { employeeId: employee.id }
  });
  assert.equal(duplicateAllocation.statusCode, 409);

  const activeAssets = await app.inject({ method: 'GET', url: `/api/v1/employees/${employee.id}/assets` });
  assert.equal(activeAssets.statusCode, 200);
  assert.equal(activeAssets.json<{ assets: Array<{ allocationId: string }> }>().assets[0]?.allocationId, allocation.id);

  const allocatedAsset = await app.inject({ method: 'GET', url: `/api/v1/assets/${asset.id}` });
  assert.equal(allocatedAsset.statusCode, 200);
  assert.equal(allocatedAsset.json<{ isAllocated: boolean; allocatedToEmployeeId: string }>().isAllocated, true);
  assert.equal(allocatedAsset.json<{ isAllocated: boolean; allocatedToEmployeeId: string }>().allocatedToEmployeeId, employee.id);

  const initialHistory = await app.inject({ method: 'GET', url: `/api/v1/assets/${asset.id}/allocations` });
  assert.equal(initialHistory.statusCode, 200);
  assert.equal(initialHistory.json<{ allocations: Array<{ id: string; returnedAt: string | null }> }>().allocations[0]?.id, allocation.id);
  assert.equal(initialHistory.json<{ allocations: Array<{ id: string; returnedAt: string | null }> }>().allocations[0]?.returnedAt, null);

  const returnedResponse = await app.inject({
    method: 'POST',
    url: `/api/v1/allocations/${allocation.id}/return`
  });
  assert.equal(returnedResponse.statusCode, 200);
  assert.ok(returnedResponse.json<{ returnedAt: string }>().returnedAt);

  const returnMissingAllocation = await app.inject({
    method: 'POST',
    url: '/api/v1/allocations/00000000-0000-4000-8000-000000000000/return'
  });
  assert.equal(returnMissingAllocation.statusCode, 404);

  const duplicateReturn = await app.inject({
    method: 'POST',
    url: `/api/v1/allocations/${allocation.id}/return`
  });
  assert.equal(duplicateReturn.statusCode, 409);

  const returnedAssets = await app.inject({ method: 'GET', url: `/api/v1/employees/${employee.id}/assets` });
  assert.equal(returnedAssets.statusCode, 200);
  assert.equal(returnedAssets.json<{ assets: unknown[] }>().assets.length, 0);

  const availableAsset = await app.inject({ method: 'GET', url: `/api/v1/assets/${asset.id}` });
  assert.equal(availableAsset.statusCode, 200);
  assert.equal(availableAsset.json<{ isAllocated: boolean; allocatedToEmployeeId: string | null }>().isAllocated, false);
  assert.equal(availableAsset.json<{ isAllocated: boolean; allocatedToEmployeeId: string | null }>().allocatedToEmployeeId, null);

  const finalHistory = await app.inject({ method: 'GET', url: `/api/v1/assets/${asset.id}/allocations` });
  const history = finalHistory.json<{ allocations: Array<{ id: string; returnedAt: string | null }> }>().allocations;
  assert.equal(history.length, 1);
  assert.equal(history[0]?.id, allocation.id);
  assert.ok(history[0]?.returnedAt);

  const auditEvents = await pool.query<{ event_type: string; entity_id: string }>(
    'SELECT event_type, entity_id FROM audit_events WHERE entity_id = $1 ORDER BY event_type',
    [allocation.id]
  );
  assert.deepEqual(auditEvents.rows.map((event) => event.event_type), ['asset.allocated', 'asset.returned']);
  assert.ok(auditEvents.rows.every((event) => event.entity_id === allocation.id));
});

test('data seeding is batched, relationally consistent, and repeatable', async () => {
  const seed = `it-${process.pid}`;
  const options = { seed, employees: 3, assets: 5, batchSize: 2 };
  const firstRun = await seedDataset(options);
  const firstAllocation = await pool.query<{ id: string }>(
    `SELECT allocation.id
       FROM asset_allocations allocation
       JOIN assets asset ON asset.id = allocation.asset_id
      WHERE asset.asset_tag = $1`,
    [`GEN-${seed.toUpperCase()}-A-000001`]
  );
  const returnResponse = await app.inject({
    method: 'POST',
    url: `/api/v1/allocations/${firstAllocation.rows[0]!.id}/return`
  });
  assert.equal(returnResponse.statusCode, 200);
  const secondRun = await seedDataset(options);

  assert.deepEqual(firstRun.counts, { employees: 3, assets: 5, allocations: 5 });
  assert.deepEqual(secondRun.counts, firstRun.counts);
  assert.ok(firstRun.elapsedMilliseconds >= 0);
  assert.ok(firstRun.rowsPerSecond >= 0);
  assert.ok(firstRun.storage.afterBytes >= firstRun.storage.beforeBytes);

  const generatedRows = await pool.query<{
    employees: string;
    assets: string;
    allocations: string;
    invalidEmployeeLinks: string;
    returnedAllocations: string;
  }>(
    `SELECT
       (SELECT count(*) FROM employees WHERE employee_number LIKE $1) AS employees,
       (SELECT count(*) FROM assets WHERE asset_tag LIKE $2) AS assets,
       (SELECT count(*) FROM asset_allocations allocation
          JOIN assets asset ON asset.id = allocation.asset_id
         WHERE asset.asset_tag LIKE $2) AS allocations,
       (SELECT count(*) FROM asset_allocations allocation
          JOIN assets asset ON asset.id = allocation.asset_id
          JOIN employees employee ON employee.id = allocation.employee_id
         WHERE asset.asset_tag LIKE $2
           AND employee.employee_number NOT LIKE $1) AS "invalidEmployeeLinks",
       (SELECT count(*) FROM asset_allocations allocation
          JOIN assets asset ON asset.id = allocation.asset_id
         WHERE asset.asset_tag LIKE $2 AND allocation.returned_at IS NOT NULL) AS "returnedAllocations"`,
    [`GEN-${seed.toUpperCase()}-E-%`, `GEN-${seed.toUpperCase()}-A-%`]
  );

  assert.deepEqual(generatedRows.rows[0], {
    employees: '3', assets: '5', allocations: '5', invalidEmployeeLinks: '0', returnedAllocations: '1'
  });
});

test('a failed data seed rolls back earlier batches', async () => {
  const seed = `rollback-${process.pid}`;
  const conflictingEmployee = createEmployee(seed, 1);
  const blocker = createEmployee('blocker', 0);
  await pool.query(
    `INSERT INTO employees (id, employee_number, first_name, last_name, email)
     VALUES ($1, $2, $3, $4, $5)`,
    [blocker.id, 'E-SEED-BLOCKER', blocker.firstName, blocker.lastName, conflictingEmployee.email]
  );

  await assert.rejects(seedDataset({ seed, employees: 2, assets: 0, batchSize: 1 }));

  const rolledBackRows = await pool.query<{ count: string }>(
    'SELECT count(*) FROM employees WHERE employee_number LIKE $1',
    [`GEN-${seed.toUpperCase()}-E-%`]
  );
  assert.equal(rolledBackRows.rows[0]?.count, '0');
});
