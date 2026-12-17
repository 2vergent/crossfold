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

const configuredAmqpUrl = process.env.AMQP_URL ?? 'amqp://crossfold:crossfold_local_dev@localhost:5672';
const testAmqpUrl = new URL(configuredAmqpUrl);
const testVhost = 'crossfold_test';
testAmqpUrl.pathname = `/${testVhost}`;

function runDocker(args, captureOutput = false) {
  const result = spawnSync('docker', ['compose', 'exec', '-T', 'rabbitmq', 'rabbitmqctl', ...args], {
    encoding: 'utf8',
    stdio: captureOutput ? 'pipe' : 'inherit',
    shell: process.platform === 'win32'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (captureOutput && result.stderr) process.stderr.write(result.stderr);
    process.exit(result.status ?? 1);
  }
  return result.stdout ?? '';
}

try {
  const vhosts = runDocker(['list_vhosts', '--silent'], true);
  if (!vhosts.split(/\r?\n/).includes(testVhost)) {
    runDocker(['add_vhost', testVhost]);
  }
  runDocker(['set_permissions', '-p', testVhost, decodeURIComponent(testAmqpUrl.username), '.*', '.*', '.*']);
} catch (error) {
  console.error('Could not prepare the isolated RabbitMQ test virtual host. Start `pnpm infra:up` first.', error);
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: testDatabaseUrl, AMQP_URL: testAmqpUrl.toString() };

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
