# Initial Database Design (Draft)

Status: conceptual model derived from `crossfold-master.md` and `initial-workflows.md`. Names, constraints, and history semantics need review before writing migrations.

## Initial entities

### Organization

- `departments`: organizational unit; may have a parent department if hierarchy is required.
- `teams`: belongs to a department.
- `employees`: belongs to a department; team membership may be many-to-many if employees can belong to multiple teams.

### Assets

- `asset_categories`: broad classification such as laptop or monitor.
- `asset_models`: model and manufacturer details; belongs to a category.
- `vendors`: supplier reference.
- `locations`: physical or logical asset location.
- `assets`: unique asset identifier/serial, model, current lifecycle status, and current location.
- `asset_allocations`: allocation lifecycle, linking one asset to one employee for a start/end interval.
- `asset_status_history`: append-only record of status changes with timestamp and actor.
- `asset_transfers`: append-only record of location or custodian transfers.

### Audit

- `audit_events`: actor, action, entity type and identifier, timestamp, and a minimal before/after representation. Avoid storing secrets or unnecessary personal data.

## Relationships and integrity rules to investigate

- A team belongs to one department; an employee's team membership cardinality remains an open requirement.
- An asset belongs to one model and may reference one current location.
- An asset may have many allocation records over time, but must not have overlapping active allocations.
- Allocation and corresponding audit/history records must be committed atomically.
- Asset status changes and transfers retain history rather than overwriting prior events.
- Deletion policy for employees, assets, and reference data must preserve historical records.

## First query patterns

- List active assets allocated to an employee.
- Retrieve allocation history for one asset.
- Search assets by serial/identifier, category, model, status, or location.
- Find unallocated assets available at a location.
- List employees with department/team filters and pagination.

## Decisions still needed

- Employee/team membership cardinality and effective dating.
- Whether allocation rows are the source of current custody or whether `assets` also stores a current custodian projection.
- Exact lifecycle states and allowed transitions.
- Audit payload and retention policy.
- Uniqueness rules for employee identifiers and asset serials.
- Expected data volumes and query latency targets.
- Physical schema ownership for Work Management and Asset Management.

The model intentionally avoids indexes, partitioning, and performance claims until the first workload and data volume are defined.
