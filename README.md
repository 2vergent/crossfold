# Crossfold

Crossfold is a systems engineering lab built around realistic business workflows. The first deployable is the Work Management API, with Work Management and Asset Management modules in one app.

## First workflow

Register an employee and an asset, allocate the asset, view the employee's active assets, return it, and inspect the allocation history. PostgreSQL enforces one active allocation per asset, and allocation/return changes are committed atomically with their audit events.

## Stack

- TypeScript on Node.js 22+
- Fastify 5
- PostgreSQL 18
- RabbitMQ, Garage S3-compatible object storage, Prometheus, and Grafana for local async processing
- SQL-first persistence with `pg` and versioned migrations
- pnpm workspaces
- Docker Compose for local PostgreSQL

## Prerequisites

- Node.js 22.13 or newer
- pnpm 11.25.0 (Corepack can provide the pinned version)
- Docker Desktop with Docker Compose

## Run locally

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
pnpm install
pnpm infra:up
docker compose ps
pnpm db:migrate
pnpm dev
```

In separate terminals, run `pnpm dev:worker` and `pnpm dev:web`; open `http://localhost:5173`.

Wait until the `db` service reports healthy before applying migrations. The API listens on `http://localhost:3000`; the health route is `GET /health`.

The database is published on host port `5433` because `5432` is already in use on the current development machine. Change `POSTGRES_HOST_PORT` and the port in `DATABASE_URL` together if needed.

`pnpm infra:up` starts PostgreSQL, RabbitMQ, Garage, Prometheus, and Grafana on loopback ports. Grafana is at `http://localhost:3001` (credentials in `.env`), and Prometheus is at `http://localhost:9090`. `pnpm db:up` starts PostgreSQL alone. Stopping services preserves named data volumes. Do not use `docker compose down -v` unless you intentionally want to delete local data.

The values in `.env.example` are local development credentials. Change them before exposing any service beyond this machine. Garage runs as one node without redundancy; it is intended only for local development.

## Asynchronous documents and traffic simulation

The web app accepts non-empty `text/plain` files up to 25 MB. The API streams each file to Garage, writes the document and an outbox event in one database transaction, and publishes confirmed work to RabbitMQ. Run the worker as a separate process with `pnpm dev:worker`. The UI shows processing status, searchable text, preview, and retry for failed documents. API and worker metrics are available at `http://localhost:3000/metrics` and `http://localhost:9464/metrics`.

The load setup is isolated to `crossfold_load_test`. It only creates that exact database on the local PostgreSQL server, resets document-processing rows and their Garage objects there, and seeds 100 employees and 150 assets. It refuses non-local PostgreSQL hosts. Add the new values from `.env.example` to an older existing `.env` if needed, then run:

```powershell
pnpm db:load-test:prepare
$env:DATABASE_URL = "postgres://crossfold:crossfold_local_dev@localhost:5433/crossfold_load_test"
pnpm dev
```

In another terminal with the same `DATABASE_URL`, run `pnpm dev:worker`. Run the baseline and ramp/spike simulations from a third terminal:

```powershell
docker compose run --rm k6 run --env PROFILE=baseline /scripts/crossfold.js
docker compose run --rm k6 run --env PROFILE=spike /scripts/crossfold.js
```

Use the same `BASE_URL` as the API address if it differs from `http://localhost:3000`. The measured local run and its limits are recorded in [the Milestones 4–5 results](docs/experiments/milestones-4-5-results.md). Re-running `pnpm db:load-test:prepare` clears only document-processing data in the load-test database and recreates the synthetic employee/asset dataset idempotently.

## Integration tests

The integration suite needs PostgreSQL, RabbitMQ, and Garage. It runs against a PostgreSQL database ending in `_test` and creates/uses a separate RabbitMQ `crossfold_test` virtual host, so it does not consume or purge messages from the normal worker queues. The suite removes only its own randomly keyed Garage objects. Never point `TEST_DATABASE_URL` at your development or production database.

Create the dedicated local database once:

```powershell
docker compose exec db psql -U crossfold -d postgres -c "CREATE DATABASE crossfold_test;"
```

Set the test URL and run the suite from the repository root:

```powershell
$env:TEST_DATABASE_URL = "postgres://crossfold:crossfold_local_dev@localhost:5433/crossfold_test"
pnpm test:integration
```

Update the URL credentials/port to match `.env` if you changed the local database settings. Start dependencies with `pnpm infra:up` before running it. The suite does not read or modify the normal `crossfold` development database.

## Generate synthetic data

Apply migrations to the configured development database, then load a deterministic dataset:

```powershell
pnpm db:migrate
pnpm data:seed -- --seed demo --employees 1000 --assets 1500 --batch-size 250
```

The seed creates synthetic employees, assets, and one active allocation per asset. It uses reserved `example.test` email addresses, stable IDs, and bounded batches in one transaction. Re-running the same seed reuses existing rows and preserves lifecycle changes such as returned allocations. Use a new seed name to create a separate dataset. Review `DATABASE_URL` in `.env` before running because the command writes to that database.

The command prints the processed row counts, elapsed load time, rows per second, and total storage for the four lifecycle tables before and after the load. Counts are rows in the requested dataset; reruns can include rows that already existed.

## Database experiments

The local Compose service preloads `pg_stat_statements`. After recreating an existing database container with the updated Compose settings, install the extension in the development database once:

```powershell
docker compose up -d --force-recreate db
docker compose exec db psql -U crossfold -d crossfold -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements;"
```

Run the connection-pool experiment against a known employee from the seed:

```powershell
pnpm db:benchmark:pool -- --employee-id 42163b53-9cf0-53a0-9e25-cbca10457cd3
```

The benchmark issues read-only queries. To start a fresh statistics window for only the current database, run:

```powershell
docker compose exec db psql -U crossfold -d crossfold -c "SELECT pg_stat_statements_reset(0, (SELECT oid FROM pg_database WHERE datname = current_database()), 0, false);"
```

Calling `pg_stat_statements_reset()` without filters clears statement statistics across the PostgreSQL instance; see the [PostgreSQL 18 function docs](https://www.postgresql.org/docs/18/pgstatstatements.html). See [the Milestone 3 report](docs/experiments/milestone-3-database-experiments.md) for the measured procedure and results.

## API routes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | API and database health |
| `POST` | `/api/v1/employees` | Register an employee |
| `GET` | `/api/v1/employees/:employeeId` | Retrieve an employee |
| `GET` | `/api/v1/employees` | List the 100 most recently created employees |
| `POST` | `/api/v1/assets` | Register an asset |
| `GET` | `/api/v1/assets/:assetId` | Retrieve an asset and allocation state |
| `GET` | `/api/v1/assets` | List the 100 most recently created assets |
| `POST` | `/api/v1/assets/:assetId/allocations` | Allocate an asset to an employee |
| `POST` | `/api/v1/allocations/:allocationId/return` | Return an allocated asset |
| `GET` | `/api/v1/employees/:employeeId/assets` | List an employee's active assets |
| `GET` | `/api/v1/assets/:assetId/allocations` | View allocation history |

Creation endpoints accept JSON. For example:

```json
{
  "employeeNumber": "E-1001",
  "firstName": "Asha",
  "lastName": "Rao",
  "email": "asha@example.test"
}
```

See [the implementation plan](docs/implementation/plan.md), [the lifecycle integration test plan](docs/implementation/lifecycle-test-plan.md), [the initial database design](docs/architecture/initial-database-design.md), and the [backend scope decision](docs/adr/0003-initial-backend-scope.md).

The web UI's implementation checklist is in [the web plan](docs/implementation/web-plan.md). Build both apps with `pnpm build`.
