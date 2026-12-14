import { performance } from 'node:perf_hooks';
import pg from 'pg';

import {
  createPoolBenchmarkMatrix,
  parsePoolBenchmarkArguments,
  percentile
} from './pool-benchmark-core.js';

const usage = `Usage: pnpm db:benchmark:pool --employee-id <uuid> [--operations <100..10000>]
Runs 1, 5, 10, and 20 connection caps against 1, 5, 20, and 50 concurrent clients.`;

const probeQuery = `
  SELECT id
  FROM asset_allocations AS pool_benchmark_probe
  WHERE employee_id = $1 AND returned_at IS NULL
`;

interface BenchmarkResult {
  poolSize: number;
  concurrency: number;
  operations: number;
  successfulOperations: number;
  errors: number;
  returnedRows: number;
  elapsedMilliseconds: number;
  operationsPerSecond: number;
  p50Milliseconds: number;
  p95Milliseconds: number;
}

try {
  const options = parsePoolBenchmarkArguments(process.argv.slice(2));
  if (!options) {
    console.info(usage);
  } else {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is required. Set it in .env before running the benchmark.');
    }

    const results: BenchmarkResult[] = [];
    for (const benchmarkCase of createPoolBenchmarkMatrix()) {
      results.push(await runCase(connectionString, options.employeeId, options.operations, benchmarkCase));
    }

    const statsPool = new pg.Pool({ connectionString, max: 1 });
    let statementStats;
    try {
      const extension = await statsPool.query<{ installed: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') AS installed"
      );
      if (!extension.rows[0]?.installed) {
        throw new Error('Install pg_stat_statements in the configured database before running this benchmark.');
      }
      const stats = await statsPool.query(
        `SELECT calls, rows, total_exec_time, mean_exec_time, shared_blks_hit, shared_blks_read
           FROM pg_stat_statements
          WHERE query LIKE '%pool_benchmark_probe%'
          ORDER BY calls DESC
          LIMIT 1`
      );
      statementStats = stats.rows[0] ?? null;
    } finally {
      await statsPool.end();
    }

    console.info(JSON.stringify({
      employeeId: options.employeeId,
      operationsPerCase: options.operations,
      results,
      pgStatStatements: statementStats
    }, null, 2));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Database pool benchmark failed.');
  process.exitCode = 1;
}

async function runCase(
  connectionString: string,
  employeeId: string,
  operations: number,
  benchmarkCase: { poolSize: number; concurrency: number }
): Promise<BenchmarkResult> {
  const pool = new pg.Pool({
    connectionString,
    max: benchmarkCase.poolSize,
    connectionTimeoutMillis: 5000,
    application_name: `crossfold-pool-p${benchmarkCase.poolSize}-c${benchmarkCase.concurrency}`
  });

  try {
    const employee = await pool.query('SELECT id FROM employees WHERE id = $1', [employeeId]);
    if (employee.rows.length === 0) {
      throw new Error(`Employee ${employeeId} does not exist in DATABASE_URL's database.`);
    }

    const warmConnections = Math.min(benchmarkCase.poolSize, benchmarkCase.concurrency);
    await Promise.all(Array.from({ length: warmConnections }, async () => {
      const client = await pool.connect();
      client.release();
    }));

    const latencies: number[] = [];
    let errors = 0;
    let returnedRows = 0;
    const startedAt = performance.now();
    await Promise.all(Array.from({ length: benchmarkCase.concurrency }, async (_, worker) => {
      for (let index = worker; index < operations; index += benchmarkCase.concurrency) {
        const queryStartedAt = performance.now();
        try {
          const result = await pool.query(probeQuery, [employeeId]);
          returnedRows += result.rowCount ?? 0;
          latencies.push(performance.now() - queryStartedAt);
        } catch {
          errors += 1;
        }
      }
    }));
    const elapsedMilliseconds = performance.now() - startedAt;

    return {
      poolSize: benchmarkCase.poolSize,
      concurrency: benchmarkCase.concurrency,
      operations,
      successfulOperations: latencies.length,
      errors,
      returnedRows,
      elapsedMilliseconds: round(elapsedMilliseconds),
      operationsPerSecond: Math.round((latencies.length / elapsedMilliseconds) * 1000),
      p50Milliseconds: latencies.length === 0 ? 0 : round(percentile(latencies, 0.5)),
      p95Milliseconds: latencies.length === 0 ? 0 : round(percentile(latencies, 0.95))
    };
  } finally {
    await pool.end();
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
