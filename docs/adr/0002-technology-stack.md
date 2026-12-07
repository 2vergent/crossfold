# ADR 0002: Initial Technology Stack

- Status: accepted
- Date: 2026-12-07
- Decision owner: project owner

## Context

Crossfold needs a practical stack for its first Work Management and Asset Management workflow, while keeping the project useful for learning database and systems engineering. The first implementation is one API deployable with a small web client. This decision selects only the starting stack; later infrastructure remains subject to its own ADRs.

## Decision

- **Backend:** TypeScript on Node.js `>=22.13`, using Fastify 5.
- **Database:** PostgreSQL 18 for the first local environment.
- **Database access:** SQL-first with `pg` (node-postgres) and versioned SQL migration files. Do not introduce an ORM for the initial slice.
- **Frontend:** React with TypeScript and Vite. Build a small workflow UI after the API contract is stable; server-side rendering is not required for the current app.
- **Monorepo:** pnpm 11 workspaces. Keep the API and web app in `apps/`; create shared packages only when there is a real second consumer.
- **Local development:** Run PostgreSQL through Docker Compose and run the API and web dev servers locally.
- **Authentication:** Defer until a workflow needs it; use synthetic data during the first slice.

TanStack Query and a UI component library are not selected yet. Choose them when the first screens establish a concrete need.

## Alternatives considered

- **Go:** a strong service runtime and useful concurrency learning, but it would add a second language beside the TypeScript frontend.
- **Java/Spring Boot or .NET:** mature enterprise ecosystems, but more framework surface than the first slice needs.
- **Python:** productive and familiar, but the project owner selected the TypeScript/Node.js path for this rewrite.
- **Node.js with a different HTTP framework:** possible, but Fastify is the selected lightweight API framework in the blueprint.
- **A full-stack/server-rendering frontend framework:** unnecessary for the current interactive workflow application.

## Consequences

- TypeScript can be used across the API and browser app, with separate deployable boundaries.
- SQL and PostgreSQL constraints remain visible and central to the learning goals.
- The API and web app can be developed and run independently within one workspace.
- The team takes on Node.js package maintenance and a PostgreSQL service in local development.
- The selected stack does not pre-decide messaging, caching, object storage, Kubernetes, or cloud hosting.

## Revisit when

A demonstrated learning goal, operational constraint, or measured limitation makes one of these choices a poor fit. Record the alternatives and migration cost in a superseding ADR.
