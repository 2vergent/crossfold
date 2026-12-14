import { pool } from '../db/pool.js';
import { parseSeedArguments, seedUsage } from './seed-arguments.js';
import { seedDataset } from './seed-dataset.js';

try {
  const options = parseSeedArguments(process.argv.slice(2));
  if (options) {
    const report = await seedDataset(options);
    console.info(JSON.stringify(report, null, 2));
  } else {
    console.info(seedUsage);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Data generation failed.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
