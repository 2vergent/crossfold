# Crossfold

Crossfold is a systems engineering lab built around realistic business workflows. The first deployable is the Work Management API, with Work Management and Asset Management modules in one app.

## First workflow

Register an employee and an asset, allocate the asset, view the employee's active assets, return it, and inspect the allocation history. PostgreSQL enforces one active allocation per asset, and allocation/return changes are committed atomically with their audit events.

## Stack

- TypeScript on Node.js 22+
- Fastify 5
- PostgreSQL 18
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
pnpm db:up
docker compose ps
pnpm db:migrate
pnpm dev
```

In a second terminal, run `pnpm dev:web` and open `http://localhost:5173`.

Wait until the `db` service reports healthy before applying migrations. The API listens on `http://localhost:3000`; the health route is `GET /health`.

The database is published on host port `5433` because `5432` is already in use on the current development machine. Change `POSTGRES_HOST_PORT` and the port in `DATABASE_URL` together if needed.

`pnpm db:up` starts PostgreSQL with a named Docker volume. Stopping the container preserves the data. Do not use `docker compose down -v` unless you intentionally want to delete the local database.

## Integration tests

The API integration suite runs against PostgreSQL through Fastify's in-process HTTP injector. It applies migrations, then clears lifecycle tables in its target database before and after the suite. The runner refuses to proceed unless the database name ends in `_test`; never point `TEST_DATABASE_URL` at your development or production database.

Create the dedicated local database once:

```powershell
docker compose exec db psql -U crossfold -d postgres -c "CREATE DATABASE crossfold_test;"
```

Set the test URL and run the suite from the repository root:

```powershell
$env:TEST_DATABASE_URL = "postgres://crossfold:crossfold_local_dev@localhost:5433/crossfold_test"
pnpm test:integration
```

Update the URL credentials/port to match `.env` if you changed the local database settings. The suite does not read or modify the normal `crossfold` development database.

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
