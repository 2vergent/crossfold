export interface PoolBenchmarkOptions {
  employeeId: string;
  operations: number;
}

export interface PoolBenchmarkCase {
  poolSize: number;
  concurrency: number;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parsePoolBenchmarkArguments(args: string[]): PoolBenchmarkOptions | null {
  if (args[0] === '--') {
    args = args.slice(1);
  }

  const values: Record<string, string> = {};
  const allowed = new Set(['--employee-id', '--operations']);

  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]!;
    if (name === '--help') {
      return null;
    }
    if (!allowed.has(name)) {
      throw new Error(`Unknown option: ${name}`);
    }
    if (values[name] !== undefined) {
      throw new Error(`Option ${name} may only be provided once.`);
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Option ${name} requires a value.`);
    }
    values[name] = value;
    index += 1;
  }

  const employeeId = values['--employee-id'];
  if (!employeeId) {
    throw new Error('--employee-id is required.');
  }
  if (!uuidPattern.test(employeeId)) {
    throw new Error('--employee-id must be a valid UUID.');
  }

  const operationText = values['--operations'];
  if (operationText !== undefined && !/^\d+$/.test(operationText)) {
    throw new Error('--operations must be a whole number.');
  }
  const operations = operationText === undefined ? 1000 : Number(operationText);
  if (!Number.isSafeInteger(operations) || operations < 100 || operations > 10_000) {
    throw new Error('--operations must be an integer between 100 and 10000.');
  }

  return { employeeId, operations };
}

export function createPoolBenchmarkMatrix(): PoolBenchmarkCase[] {
  const poolSizes = [1, 5, 10, 20];
  const concurrencies = [1, 5, 20, 50];

  return poolSizes.flatMap((poolSize) =>
    concurrencies.map((concurrency) => ({ poolSize, concurrency }))
  );
}

export function percentile(samples: number[], fraction: number): number {
  if (samples.length === 0) {
    throw new Error('At least one sample is required.');
  }
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) {
    throw new Error('Percentile fraction must be between 0 and 1.');
  }

  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[Math.ceil(fraction * sorted.length) - 1]!;
}
