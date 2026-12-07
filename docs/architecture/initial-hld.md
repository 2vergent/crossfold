# Initial High-Level Design

Status: accepted starting boundary; detailed contracts and data ownership decisions remain open.

## Starting shape

Use one **Work Management API** deployable with two in-process business modules: Work Management and Asset Management. The first workflow uses employee records from Work Management and asset allocation operations from Asset Management. Keep module ownership clear in code and data access. A separate worker, broker, frontend, and independently deployed services are later milestones, not prerequisites for the first workflow.

```text
Client
  |
  v
Work Management API
  +-- Work Management module
  +-- Asset Management module
  +-- Persistence boundary
          |
          v
      PostgreSQL (proposed by blueprint)
```

## Boundaries

- Each module owns its business rules and public application operations.
- Cross-module behavior uses explicit module interfaces.
- Modules do not write directly into one another's tables.
- Asset allocation and its audit record must commit atomically.
- Begin with one local PostgreSQL instance; schema ownership and physical separation remain design choices.

## To decide before implementation

- Employee and asset fields, identifiers, and state transitions.
- API resource shapes, error responses, and pagination.
- Whether the modules need separate PostgreSQL schemas.
- Audit event fields and retention.

The language, runtime, API framework, database, database access, workspace, and local development choices are recorded in [ADR 0002](../adr/0002-technology-stack.md). Split a module into a deployable only when a measured requirement supports the added operational cost.
