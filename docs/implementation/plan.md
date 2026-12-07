# First Backend Implementation Plan

Status: execution plan for the first Crossfold vertical slice.

## Goal

Deliver a locally runnable Work Management API that can register employees and assets, allocate and return assets, list an employee's active assets, and show an asset's allocation history. Allocation state and its audit record must be written atomically. PostgreSQL must enforce at most one active allocation per asset.

## Runtime baseline

- Node.js `>=22.13`; the current local runtime is `22.15.1`.
- pnpm `11.25.0`.
- Fastify 5, PostgreSQL driver `pg` 8, TypeScript 5.9, and `tsx` 4; `pnpm-lock.yaml` records the exact resolved packages.
- PostgreSQL `18.7-alpine` for local development, using its versioned data directory under `/var/lib/postgresql`.

## Scope boundaries

Included:

- Fastify API with a health endpoint.
- Employee create and retrieve operations.
- Capped employee and asset list operations to support selection in the web app.
- Asset create and retrieve operations.
- Asset allocation and return operations.
- Employee's active asset list and asset allocation history.
- PostgreSQL schema, versioned SQL migration runner, and local Docker Compose database.
- Clear local setup and run instructions.

Outside this backend pass:

- Authentication, departments/teams, tickets, approvals, SLAs, transfer/maintenance workflows, message broker, caching, and cloud deployment. The React UI is implemented separately under the web plan.
- ORM, generic repository framework, shared packages, and application containerization.

## API surface

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Confirm the API can reach PostgreSQL |
| `GET` | `/api/v1/employees` | List the 100 most recently created employees |
| `POST` | `/api/v1/employees` | Register an employee |
| `GET` | `/api/v1/employees/:employeeId` | Retrieve an employee |
| `POST` | `/api/v1/assets` | Register an asset |
| `GET` | `/api/v1/assets` | List the 100 most recently created assets with allocation state |
| `GET` | `/api/v1/assets/:assetId` | Retrieve an asset and current allocation state |
| `POST` | `/api/v1/assets/:assetId/allocations` | Allocate an available asset to an employee |
| `POST` | `/api/v1/allocations/:allocationId/return` | Return an active allocation |
| `GET` | `/api/v1/employees/:employeeId/assets` | List an employee's active assets |
| `GET` | `/api/v1/assets/:assetId/allocations` | Retrieve an asset's allocation history |

Invalid request bodies return `400`; unknown records return `404`; duplicate identifiers, already allocated assets, and already returned allocations return `409`. Unexpected failures return a generic `500` response and are logged by Fastify.

## Data model

Start with four tables: `employees`, `assets`, `asset_allocations`, and `audit_events`.

- Employee number, email, and asset tag are unique.
- Current availability is derived from whether an asset has an allocation with no return time; avoid a second mutable status field for the first slice.
- A partial unique index on active allocations is the database backstop against duplicate allocations.
- Allocation and return transactions write their corresponding audit event before commit.
- Historical allocations remain after return. No delete endpoints are included.

## Repository layout

```text
apps/work-management-api/
  src/
    app.ts
    server.ts
    config.ts
    errors.ts
    db/
      pool.ts
      transaction.ts
      migrate.ts
      migrations/001_initial.sql
    modules/
      work-management/employees.ts
      asset-management/assets.ts
docs/implementation/plan.md
compose.yaml
.env.example
```

Keep SQL in the route module for simple reads/writes. Keep the multi-step allocation/return transactions explicit and local to those handlers. Do not add service/repository layers until there is enough repeated behavior to justify them.

## Ordered task list

### 1. Workspace and app configuration

- [x] Add workspace scripts and API package scripts.
- [x] Configure strict TypeScript compilation and a TypeScript watch runner.
- [x] Add only the Fastify, PostgreSQL, TypeScript, and Node type dependencies needed by this app.
- [x] Add local environment variable examples and ignore the real `.env` file.

### 2. Local PostgreSQL

- [x] Add a PostgreSQL Compose service with a named data volume and health check.
- [x] Bind the database port to loopback for local development.
- [x] Document how to copy `.env.example`, start the database, and stop it without deleting its data.

### 3. Database foundation

- [x] Create one initial SQL migration for the four tables, foreign keys, checks, and indexes.
- [x] Add a small migration runner that records applied migration filenames and applies each new file in a transaction.
- [x] Add a shared `pg` pool with a small, explicit connection limit and clean shutdown.

### 4. API foundation and employees

- [x] Build the Fastify app with centralized request validation, not-found handling, and error responses.
- [x] Add a database-backed `/health` endpoint.
- [x] Implement employee create and retrieve endpoints with database uniqueness enforcement.

### 5. Assets and lifecycle

- [x] Implement asset create and retrieve endpoints; show whether it is currently allocated.
- [x] Implement allocation in a transaction that locks the asset row, confirms the employee exists, inserts the allocation and audit event, then commits.
- [x] Keep a partial unique index as a database-level concurrency backstop.
- [x] Implement return in a transaction that locks the allocation, closes it, writes the audit event, and commits.
- [x] Implement active employee asset listing and per-asset allocation history.
- [x] Map expected database conflicts to readable `409` responses without leaking SQL details.

### 6. Runbook and delivery notes

- [x] Document environment setup, database startup, migrations, API startup, routes, and sample requests.
- [x] Record follow-up work for the frontend and broader Work Management features.

## Completion criteria

- The API and database run locally using the documented commands.
- The full employee/asset allocation and return workflow persists correctly.
- PostgreSQL prevents two active allocations for one asset, including concurrent requests.
- Audit events commit or roll back with the corresponding lifecycle change.
- Errors are understandable, unexpected failures are logged, and the code remains in the module layout above.

## Deliberate implementation choices

- The frontend is a separate app and is tracked in [the web UI plan](web-plan.md).
- No automatic schema migration on API startup; apply migrations explicitly.
- No application Dockerfile yet; Docker Desktop is used for the local PostgreSQL service.
- PostgreSQL integration coverage for the first lifecycle is tracked in [the lifecycle test plan](lifecycle-test-plan.md).
