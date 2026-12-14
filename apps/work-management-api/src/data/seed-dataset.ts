import { performance } from 'node:perf_hooks';
import type { PoolClient } from 'pg';

import { pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import {
  createAllocation,
  createAsset,
  createEmployee,
  createSeedOptions,
  type SeedOptions
} from './generator.js';

export interface SeedReport {
  seed: string;
  counts: {
    employees: number;
    assets: number;
    allocations: number;
  };
  elapsedMilliseconds: number;
  rowsPerSecond: number;
  storage: {
    beforeBytes: number;
    afterBytes: number;
    changeBytes: number;
  };
}

export async function seedDataset(input: SeedOptions): Promise<SeedReport> {
  const options = createSeedOptions(input);
  const beforeBytes = await tableStorageBytes();
  const startedAt = performance.now();
  const counts = await withTransaction(async (client) => loadRows(client, options));
  const elapsedMilliseconds = performance.now() - startedAt;
  const afterBytes = await tableStorageBytes();
  const totalRows = options.employees + options.assets + options.assets;

  return {
    seed: options.seed,
    counts,
    elapsedMilliseconds: Math.round(elapsedMilliseconds * 100) / 100,
    rowsPerSecond: elapsedMilliseconds === 0 ? 0 : Math.round((totalRows / elapsedMilliseconds) * 1000),
    storage: {
      beforeBytes,
      afterBytes,
      changeBytes: afterBytes - beforeBytes
    }
  };
}

async function loadRows(client: PoolClient, options: SeedOptions): Promise<SeedReport['counts']> {
  let employees = 0;
  let assets = 0;
  let allocations = 0;

  for (let start = 0; start < options.employees; start += options.batchSize) {
    const rows = Array.from(
      { length: Math.min(options.batchSize, options.employees - start) },
      (_, offset) => createEmployee(options.seed, start + offset)
    );
    await client.query(
      `INSERT INTO employees (id, employee_number, first_name, last_name, email)
       SELECT * FROM unnest($1::uuid[], $2::varchar[], $3::varchar[], $4::varchar[], $5::varchar[])
       ON CONFLICT (id) DO NOTHING`,
      [
        rows.map((row) => row.id),
        rows.map((row) => row.employeeNumber),
        rows.map((row) => row.firstName),
        rows.map((row) => row.lastName),
        rows.map((row) => row.email)
      ]
    );
    employees += rows.length;
  }

  for (let start = 0; start < options.assets; start += options.batchSize) {
    const length = Math.min(options.batchSize, options.assets - start);
    const assetRows = Array.from({ length }, (_, offset) => createAsset(options.seed, start + offset));
    await client.query(
      `INSERT INTO assets (id, asset_tag, name, category, serial_number)
       SELECT * FROM unnest($1::uuid[], $2::varchar[], $3::varchar[], $4::varchar[], $5::varchar[])
       ON CONFLICT (id) DO NOTHING`,
      [
        assetRows.map((row) => row.id),
        assetRows.map((row) => row.assetTag),
        assetRows.map((row) => row.name),
        assetRows.map((row) => row.category),
        assetRows.map((row) => row.serialNumber)
      ]
    );
    assets += assetRows.length;

    const allocationRows = assetRows.map((asset, offset) => {
      const assetIndex = start + offset;
      const allocation = createAllocation(options.seed, assetIndex, options.employees, options.assets);
      const employee = createEmployee(options.seed, allocation.employeeIndex);
      return {
        id: allocation.id,
        assetId: asset.id,
        employeeId: employee.id,
        allocatedAt: allocation.allocatedAt
      };
    });
    const allocationIds = allocationRows.map((row) => row.id);
    const assetIds = allocationRows.map((row) => row.assetId);
    const employeeIds = allocationRows.map((row) => row.employeeId);
    await client.query(
      `INSERT INTO asset_allocations (id, asset_id, employee_id, allocated_at)
       SELECT generated.id, generated.asset_id, generated.employee_id, generated.allocated_at
         FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::timestamptz[])
              AS generated(id, asset_id, employee_id, allocated_at)
        WHERE NOT EXISTS (
          SELECT 1 FROM asset_allocations allocation WHERE allocation.id = generated.id
        )`,
      [
        allocationIds,
        assetIds,
        employeeIds,
        allocationRows.map((row) => row.allocatedAt)
      ]
    );
    allocations += allocationRows.length;
  }

  return { employees, assets, allocations };
}

async function tableStorageBytes(): Promise<number> {
  const result = await pool.query<{ bytes: string }>(
    `SELECT pg_total_relation_size('employees')
          + pg_total_relation_size('assets')
          + pg_total_relation_size('asset_allocations')
          + pg_total_relation_size('audit_events') AS bytes`
  );

  return Number(result.rows[0]?.bytes ?? 0);
}
