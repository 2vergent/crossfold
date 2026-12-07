# ADR 0003: Initial Backend and Feature Scope

- Status: accepted
- Date: 2026-12-07
- Decision owner: project owner

## Context

Crossfold needs a bounded first backend that exercises relational modeling, transactions, concurrency, and audit history without creating several deployables before their boundaries are understood.

## Decision

Start with one deployable named **Work Management API**, located at `apps/work-management-api`. It contains two in-process modules:

- **Work Management:** employee records needed by the first workflow.
- **Asset Management:** asset registration, allocation, return, and lifecycle history.

The first end-to-end workflow is:

1. Register and retrieve an employee.
2. Register and retrieve an asset.
3. Allocate the asset to the employee.
4. List the employee's active assets.
5. Return the asset and inspect its allocation history.

Only one active allocation may exist for an asset. Allocation/return state and the corresponding audit entry must be persisted atomically. The initial slice uses synthetic data and defers authentication.

Ticket workflows, departments and teams, approvals, comments, SLA processing, transfers, and maintenance are later features; they do not expand the first slice.

## Alternatives considered

- Build separate Work Management and Asset Management services immediately: provides independent deployment but adds network and cross-service consistency problems before the domain boundaries have been measured.
- Start with the ticket workflow: exercises useful state transitions, but does not directly prove the database concurrency and allocation behavior that the blueprint identifies as a core learning goal.
- Build a broad employee and inventory administration API first: risks expanding CRUD scope without completing one observable end-to-end workflow.

## Consequences

- The first implementation has a clear app boundary and measurable completion criteria.
- Some broader Work Management and Asset Management capabilities wait until the allocation flow is complete.
- The modules share a deployable initially, while keeping ownership explicit for possible future extraction.

## Revisit when

The allocation workflow is complete and measured, or when requirements reveal a distinct release, scaling, security, reliability, or ownership need for a different boundary.
