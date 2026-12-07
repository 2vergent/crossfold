import { spawnSync } from 'node:child_process';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  console.error('TEST_DATABASE_URL is required. Point it at a dedicated database ending in _test.');
  process.exit(1);
}

let databaseName;

try {
  databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.slice(1));
} catch {
  console.error('TEST_DATABASE_URL must be a valid PostgreSQL connection URL.');
  process.exit(1);
}

if (!databaseName.endsWith('_test')) {
  console.error('Refusing to run integration tests: the database name must end in _test.');
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: testDatabaseUrl };

function runPnpm(args) {
  const result = spawnSync('pnpm', args, {
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  if (result.error) {
    console.error(`Could not start pnpm: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

runPnpm(['--filter', '@crossfold/work-management-api', 'db:migrate']);
runPnpm(['--filter', '@crossfold/work-management-api', 'test:integration']);
