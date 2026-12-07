# Web UI Implementation Plan

Status: implementation complete for the first UI slice. Future work is tracked in the deferred scope below.

## Runtime baseline

- React `19.3`, Vite `8.4`, and `@vitejs/plugin-react` `6.3`.
- Node.js `>=22.13`; Vite 8 requires Node.js `20.19+` or `22.12+`.
- `pnpm-lock.yaml` records the exact resolved dependency versions.

## Goal

Provide a straightforward browser interface for the employee-to-asset workflow: create employees and assets, allocate an asset, view an employee's active assets, return an allocation, and inspect an asset's history.

## Scope boundaries

Included:

- React, TypeScript, and Vite app in `apps/web`.
- Small list endpoints for employees and assets so users can choose existing records after a page reload.
- One page with employee and asset creation forms, allocation controls, active allocations, and history.
- Vite development proxy to the existing API at `/api`.
- Clear loading, empty, and API error states; responsive layout; native form controls.

Deferred:

- Authentication, routing, shared component packages, UI component libraries, server rendering, TanStack Query, and a polished dashboard.
- Search and pagination; the initial list endpoints return at most 100 most recently created records.

## API additions

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/employees` | List up to 100 most recently created employees |
| `GET` | `/api/v1/assets` | List up to 100 most recently created assets with allocation state |

These are read-only additions to support record selection in the UI. Existing write and lifecycle routes remain unchanged.

## Page layout

1. **People and assets:** two compact forms and recent-record tables.
2. **Allocate an asset:** employee and available-asset selectors with one action button.
3. **Current allocations:** selected employee's active assets with return actions.
4. **Asset history:** selected asset's allocation timeline.

The app uses local React state and plain `fetch` calls. Keep each API operation in one small typed client module and keep the UI in one page component until more pages exist.

## Ordered task list

### 1. API list endpoints

- [x] Add a capped employee list endpoint.
- [x] Add a capped asset list endpoint that returns `isAllocated` and current assignee ID.
- [x] Document the route additions and response shapes.

### 2. Web workspace setup

- [x] Add the `@crossfold/web` workspace package and Vite scripts.
- [x] Add React, React DOM, TypeScript, Vite, and the React Vite plugin.
- [x] Configure strict TypeScript and a Vite proxy for `/api` to `http://localhost:3000`.
- [x] Add the HTML entry point and React bootstrap.

### 3. Workflow UI

- [x] Add typed fetch functions for employee, asset, allocation, return, and history endpoints.
- [x] Load employees/assets on page start and keep selections in React state.
- [x] Add employee and asset creation forms with inline success/error states.
- [x] Add allocation controls that show available assets only.
- [x] Show active allocations and return actions for the selected employee.
- [x] Show the selected asset's allocation history.
- [x] Add simple responsive styling with semantic headings, labels, and buttons.

### 4. Run instructions

- [x] Add separate API and web dev commands to the root workspace.
- [x] Document opening the UI and keeping the API/database running.

## Completion criteria

- The web app builds with strict TypeScript.
- The UI can execute the entire API workflow without asking the user to copy record IDs.
- API failures are visible and understandable; empty/loading states are explicit.
- The implementation uses native controls and a small amount of CSS without adding UI abstractions.

## Deliberate implementation choices

- No UI library or server-state library for this first screen.
- No browser tests are added as part of this implementation pass.
- Keep this first page focused on the current workflow; add routes only when a second page exists.
