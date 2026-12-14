import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createPoolBenchmarkMatrix,
  parsePoolBenchmarkArguments,
  percentile
} from '../benchmarks/pool-benchmark-core.js';

const employeeId = '42163b53-9cf0-53a0-9e25-cbca10457cd3';

test('pool benchmark arguments require a UUID and accept a bounded operation count', () => {
  assert.deepEqual(parsePoolBenchmarkArguments(['--employee-id', employeeId, '--operations', '250']), {
    employeeId,
    operations: 250
  });
  assert.throws(() => parsePoolBenchmarkArguments([]), /--employee-id is required/);
  assert.throws(() => parsePoolBenchmarkArguments(['--employee-id', 'invalid']), /valid UUID/);
  assert.throws(() => parsePoolBenchmarkArguments(['--employee-id', employeeId, '--operations', '99']), /100 and 10000/);
  assert.throws(() => parsePoolBenchmarkArguments(['--employee-id', employeeId, '--operations', '1e3']), /whole number/);
  assert.throws(() => parsePoolBenchmarkArguments(['--employee-id', employeeId, '--unknown', '1']), /Unknown option/);
});

test('pool benchmark matrix covers each planned cap and concurrency without duplicates', () => {
  const matrix = createPoolBenchmarkMatrix();

  assert.equal(matrix.length, 16);
  assert.equal(new Set(matrix.map(({ poolSize, concurrency }) => `${poolSize}:${concurrency}`)).size, 16);
  assert.deepEqual([...new Set(matrix.map(({ poolSize }) => poolSize))], [1, 5, 10, 20]);
  assert.deepEqual([...new Set(matrix.map(({ concurrency }) => concurrency))], [1, 5, 20, 50]);
});

test('percentile uses nearest-rank and rejects invalid samples', () => {
  const values = Array.from({ length: 100 }, (_, index) => index + 1);

  assert.equal(percentile(values, 0.5), 50);
  assert.equal(percentile(values, 0.95), 95);
  assert.throws(() => percentile([], 0.95), /[Aa]t least one/);
  assert.throws(() => percentile(values, 1.1), /between 0 and 1/);
});
