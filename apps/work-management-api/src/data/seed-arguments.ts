import { createSeedOptions, type SeedOptions } from './generator.js';

export const seedUsage = `Usage: pnpm data:seed -- --seed <name> [options]

Options:
  --employees <count>  Number of employees (default: 100, max: 1000000)
  --assets <count>     Number of assets and active allocations (default: 150, max: 1000000)
  --batch-size <count> Rows per database batch (default: 500, max: 1000)
  --help               Show this help`;

export function parseSeedArguments(args: string[]): SeedOptions | null {
  if (args[0] === '--') {
    args = args.slice(1);
  }

  const values: Record<string, string> = {};
  const allowed = new Set(['--seed', '--employees', '--assets', '--batch-size']);

  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]!;
    if (name === '--help') {
      return null;
    }
    if (!allowed.has(name)) {
      throw new Error(`Unknown option: ${name}\n\n${seedUsage}`);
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

  if (!values['--seed']) {
    throw new Error(`--seed is required.\n\n${seedUsage}`);
  }

  return createSeedOptions({
    seed: values['--seed'],
    employees: parseCount('--employees', values['--employees'], 100),
    assets: parseCount('--assets', values['--assets'], 150),
    batchSize: parseCount('--batch-size', values['--batch-size'], 500)
  });
}

function parseCount(name: string, value: string | undefined, defaultValue: number): number {
  if (value === undefined) {
    return defaultValue;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be a whole number.`);
  }

  return Number(value);
}
