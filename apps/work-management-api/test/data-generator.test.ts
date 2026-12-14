import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createAsset,
  createEmployee,
  createSeedOptions,
  createAllocation
} from '../src/data/generator.js';
import { parseSeedArguments } from '../src/data/seed-arguments.js';

test('the same seed and row number produce stable employee fields and IDs', () => {
  assert.deepEqual(createEmployee('demo', 0), createEmployee('demo', 0));
  assert.equal(createEmployee('demo', 0).employeeNumber, 'GEN-DEMO-E-000001');
  assert.equal(createEmployee('demo', 0).email, 'demo.employee.1@example.test');
});

test('different seeds produce different stable identifiers', () => {
  assert.notEqual(createEmployee('alpha', 0).id, createEmployee('beta', 0).id);
  assert.notEqual(createAsset('alpha', 0).assetTag, createAsset('beta', 0).assetTag);
});

test('generated employees and assets satisfy required schema fields', () => {
  const employee = createEmployee('demo', 41);
  const asset = createAsset('demo', 41);

  assert.match(employee.id, /^[0-9a-f-]{36}$/);
  assert.ok(employee.employeeNumber.length > 0);
  assert.ok(employee.firstName.length > 0);
  assert.ok(employee.lastName.length > 0);
  assert.match(employee.email, /^[^@]+@example\.test$/);
  assert.ok(asset.assetTag.length > 0);
  assert.ok(asset.name.length > 0);
  assert.ok(asset.category.length > 0);
  assert.ok(asset.serialNumber.length > 0);
});

test('allocations have stable IDs and map assets to an existing employee index', () => {
  const allocation = createAllocation('demo', 7, 3, 8);

  assert.deepEqual(allocation, createAllocation('demo', 7, 3, 8));
  assert.equal(allocation.employeeIndex, 1);
  assert.equal(allocation.assetIndex, 7);
  assert.match(allocation.id, /^[0-9a-f-]{36}$/);
});

test('seed options reject invalid seed, counts, and asset relationships', () => {
  assert.throws(() => createSeedOptions({ seed: '', employees: 1, assets: 1, batchSize: 10 }));
  assert.throws(() => createSeedOptions({ seed: 'not a seed', employees: 1, assets: 1, batchSize: 10 }));
  assert.throws(() => createSeedOptions({ seed: 'demo', employees: -1, assets: 0, batchSize: 10 }));
  assert.throws(() => createSeedOptions({ seed: 'demo', employees: 0, assets: 1, batchSize: 10 }));
  assert.throws(() => createSeedOptions({ seed: 'demo', employees: 1, assets: 1, batchSize: 0 }));
  assert.deepEqual(createSeedOptions({ seed: 'demo', employees: 1, assets: 1, batchSize: 2 }), {
    seed: 'demo', employees: 1, assets: 1, batchSize: 2
  });
});

test('CLI arguments require a seed and reject malformed options', () => {
  assert.deepEqual(parseSeedArguments(['--seed', 'demo']), {
    seed: 'demo', employees: 100, assets: 150, batchSize: 500
  });
  assert.deepEqual(parseSeedArguments(['--', '--seed', 'demo']), {
    seed: 'demo', employees: 100, assets: 150, batchSize: 500
  });
  assert.equal(parseSeedArguments(['--help']), null);
  assert.throws(() => parseSeedArguments([]), /--seed is required/);
  assert.throws(() => parseSeedArguments(['--seed', 'demo', '--employees', '1.5']), /whole number/);
  assert.throws(() => parseSeedArguments(['--seed', 'demo', '--unknown', '1']), /Unknown option/);
});
