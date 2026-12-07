# Asset Lifecycle Integration Test Plan

Status: implementation complete for the first API reliability pass.

## Goal

Prove the employee-to-asset lifecycle works against PostgreSQL through the public HTTP routes, including persisted state, expected error responses, and audit records. Keep the suite small and safe to run locally.

## Scope

Included:

- Use Fastify's in-process `inject` API so tests exercise routing, validation, handlers, SQL, and error mapping without binding a network port.
- Use a dedicated PostgreSQL database named with the `_test` suffix; never run destructive test cleanup against the normal development database.
- Apply the existing SQL migrations to that test database before the suite.
- Cover employee and asset creation, invalid request bodies, duplicate identifiers, allocation, employee active-asset listing, asset allocation state, allocation history, return, duplicate allocation/return conflicts, missing records, and persisted audit events.
- Document test database setup and the exact command to run the suite.

Deferred:

- Browser end-to-end tests, load tests, randomized/property tests, and broader employee/asset CRUD coverage.
- New API behavior or architectural layers unless the integration suite exposes a concrete defect.

## Ordered tasks

### 1. Isolate the test database

- [x] Require `TEST_DATABASE_URL` for the integration test command.
- [x] Refuse to run unless the target database name ends in `_test`.
- [x] Run the existing migration command with the test URL before starting the suite.
- [x] Keep test cleanup scoped to the dedicated database.

### 2. Exercise the lifecycle over HTTP

- [x] Build the Fastify app and use `inject` for requests.
- [x] Verify valid employee and asset creation persists and list/get routes return them.
- [x] Verify invalid bodies and duplicate employee/asset identifiers map to `400` and `409`.
- [x] Verify allocation, active employee assets, current asset state, and allocation history.
- [x] Verify duplicate allocation, unknown employee/asset/allocation, and duplicate return map to expected errors.
- [x] Verify return updates current state, preserves history, and records matching audit events.

### 3. Run and document

- [x] Add a root `pnpm test:integration` command.
- [x] Document how to create the test database and configure its URL.
- [x] Run the integration suite and production build; fix any failures found.

## Completion criteria

- The suite exercises the real PostgreSQL schema and all major lifecycle route transitions.
- Running it without a test URL or with a non-test database URL fails before any table cleanup.
- All expected success and error statuses are verified, including audit persistence.
- The suite passes locally and the API/web production build still succeeds.
