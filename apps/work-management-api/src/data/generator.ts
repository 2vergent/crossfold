import { createHash } from 'node:crypto';

export interface SeedOptions {
  seed: string;
  employees: number;
  assets: number;
  batchSize: number;
}

export interface EmployeeSeedRow {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
}

export interface AssetSeedRow {
  id: string;
  assetTag: string;
  name: string;
  category: string;
  serialNumber: string;
}

export interface AllocationSeedRow {
  id: string;
  employeeIndex: number;
  assetIndex: number;
  allocatedAt: string;
}

const firstNames = ['Asha', 'Dev', 'Ira', 'Kabir', 'Maya', 'Neel', 'Riya', 'Vihaan'];
const lastNames = ['Bose', 'Iyer', 'Kapoor', 'Mehta', 'Nair', 'Rao', 'Shah', 'Thomas'];
const assetTypes = [
  { name: 'Laptop', category: 'Computer' },
  { name: 'Monitor', category: 'Display' },
  { name: 'Phone', category: 'Mobile' },
  { name: 'Keyboard', category: 'Peripheral' }
];

export function createSeedOptions(options: SeedOptions): SeedOptions {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(options.seed)) {
    throw new Error('Seed must be 1-32 lowercase letters, numbers, or hyphens and start with a letter or number.');
  }

  for (const [name, value] of Object.entries({
    employees: options.employees,
    assets: options.assets
  })) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) {
      throw new Error(`${name} must be an integer from 0 to 1000000.`);
    }
  }

  if (options.assets > 0 && options.employees === 0) {
    throw new Error('At least one employee is required when generating assets.');
  }

  if (!Number.isSafeInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 1000) {
    throw new Error('Batch size must be an integer from 1 to 1000.');
  }

  return options;
}

export function createEmployee(seed: string, index: number): EmployeeSeedRow {
  const number = index + 1;

  return {
    id: stableId('employee', seed, index),
    employeeNumber: `GEN-${seed.toUpperCase()}-E-${String(number).padStart(6, '0')}`,
    firstName: firstNames[index % firstNames.length]!,
    lastName: lastNames[Math.floor(index / firstNames.length) % lastNames.length]!,
    email: `${seed}.employee.${number}@example.test`
  };
}

export function createAsset(seed: string, index: number): AssetSeedRow {
  const number = index + 1;
  const assetType = assetTypes[index % assetTypes.length]!;

  return {
    id: stableId('asset', seed, index),
    assetTag: `GEN-${seed.toUpperCase()}-A-${String(number).padStart(6, '0')}`,
    name: `${assetType.name} ${number}`,
    category: assetType.category,
    serialNumber: `GEN-${seed.toUpperCase()}-SER-${String(number).padStart(6, '0')}`
  };
}

export function createAllocation(
  seed: string,
  assetIndex: number,
  employeeCount: number,
  assetCount: number
): AllocationSeedRow {
  if (!Number.isSafeInteger(employeeCount) || employeeCount < 1) {
    throw new Error('At least one employee is required to generate allocations.');
  }
  if (!Number.isSafeInteger(assetIndex) || assetIndex < 0 || assetIndex >= assetCount) {
    throw new Error('Asset index is outside the generated asset range.');
  }

  return {
    id: stableId('allocation', seed, assetIndex),
    employeeIndex: assetIndex % employeeCount,
    assetIndex,
    allocatedAt: new Date(Date.UTC(2025, 0, 1) + assetIndex * 60_000).toISOString()
  };
}

function stableId(entity: string, seed: string, index: number): string {
  const bytes = createHash('sha256').update(`crossfold:${entity}:${seed}:${index}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
