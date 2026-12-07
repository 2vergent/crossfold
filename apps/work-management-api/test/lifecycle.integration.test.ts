import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { buildApp } from '../src/app.js';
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
