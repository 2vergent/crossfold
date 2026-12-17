import { spawnSync } from 'node:child_process';

const developmentUrl = process.env.DATABASE_URL;
if (!developmentUrl) throw new Error('DATABASE_URL is required in .env.');

const databaseUrl = process.env.LOAD_TEST_DATABASE_URL ?? loadTestUrlFrom(developmentUrl);

const parsed = new URL(databaseUrl);
if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
  throw new Error('LOAD_TEST_DATABASE_URL must be a PostgreSQL URL.');
}
if (decodeURIComponent(parsed.pathname.slice(1)) !== 'crossfold_load_test') {
  throw new Error('Refusing to prepare a database unless its name is exactly crossfold_load_test.');
}

if (!sameServer(databaseUrl, developmentUrl)) {
  throw new Error('LOAD_TEST_DATABASE_URL must use the same local PostgreSQL server as DATABASE_URL.');
}

function sameServer(left, right) {
  const a = new URL(left);
  const b = new URL(right);
  return a.hostname === b.hostname && a.port === b.port && decodeURIComponent(a.username) === decodeURIComponent(b.username);
}

function loadTestUrlFrom(value) {
  const url = new URL(value);
  if (decodeURIComponent(url.pathname.slice(1)) !== 'crossfold') {
    throw new Error('Set LOAD_TEST_DATABASE_URL explicitly when DATABASE_URL does not name crossfold.');
  }
  url.pathname = '/crossfold_load_test';
  return url.toString();
}

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const dev = new URL(developmentUrl);
if (dev.hostname !== 'localhost' && dev.hostname !== '127.0.0.1') {
  throw new Error('Refusing to create a load-test database on a non-local PostgreSQL host.');
}

const createDatabase = spawnSync('docker', ['compose', 'exec', '-T', 'db', 'createdb', '-U', decodeURIComponent(parsed.username), 'crossfold_load_test'], { encoding: 'utf8', shell: process.platform === 'win32' });
if (createDatabase.error) throw createDatabase.error;
if (createDatabase.status !== 0 && !createDatabase.stderr.includes('already exists')) {
  process.stderr.write(createDatabase.stderr);
  process.exit(createDatabase.status ?? 1);
}
const childEnv = { ...process.env, DATABASE_URL: databaseUrl };
run('pnpm', ['--filter', '@crossfold/work-management-api', 'db:migrate'], childEnv);
run('pnpm', ['--filter', '@crossfold/work-management-api', 'db:load-test:reset'], childEnv);
run('pnpm', ['--filter', '@crossfold/work-management-api', 'data:seed', '--', '--seed', 'load-test', '--employees', '100', '--assets', '150', '--batch-size', '100'], childEnv);
