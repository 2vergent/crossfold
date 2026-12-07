# Initial Backend Scope

Status: accepted initial scope. Detailed field validation and API contracts remain to be designed.

This scope is recorded in [ADR 0003](../adr/0003-initial-backend-scope.md).

## Backend app

Start with one deployable: the **Work Management API**. It contains Work Management and Asset Management modules. The first slice focuses on the employee-to-asset lifecycle.

## Included in the first slice

- Create and retrieve employees.
- Register and retrieve assets.
- Allocate an available asset to an employee.
- Return or release an allocated asset.
- List an employee's active assets.
- Retrieve an asset's allocation history.
- Record allocation and return actions in an audit history.
- Reject concurrent attempts to allocate the same asset so only one active allocation can exist.

Allocation state changes and their audit entries must commit atomically.

## Later features in the same backend

- Departments and teams.
- Tickets/work items, assignment, approvals, comments, status history, and SLA policies.
- Asset transfers, maintenance, warranty tracking, and broader inventory reconciliation.

## First end-to-end workflow

Register an employee, register an asset, allocate the asset, retrieve the employee's active assets, return the asset, and inspect its history.

## Remaining requirements before implementation

- Define required employee and asset fields and uniqueness rules.
- Define asset and allocation state transitions and return semantics.
- Choose API resource shapes, validation rules, and pagination behavior.
- Define audit fields and retention expectations.
- Set initial data-volume and latency targets before benchmarking.
- Authentication is deferred for this slice; use synthetic data.
