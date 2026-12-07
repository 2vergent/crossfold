# ADR 0001: Start with a Modular Monolith

- Status: accepted
- Date: 2026-12-07

## Context

The first workflows span Work Management and Asset Management. Starting with multiple services would add network, deployment, and data-consistency problems before the basic business boundaries are understood.

## Decision

Build one API deployable with explicit Work Management and Asset Management modules. Keep module interfaces and data ownership clear so a future extraction remains possible if a measured need appears.

## Alternatives

- Separate services immediately: stronger deployment isolation, with higher operational and distributed-transaction cost.
- One unstructured application module: simplest initially, but weak boundaries make later change harder.

## Consequences

- Local development and the first vertical slice stay simple.
- Module boundaries must be enforced in code and reviewed as the system grows.
- Independent scaling and deployment are unavailable until a justified extraction.

## Revisit when

A module has a distinct scaling, reliability, security, ownership, or release requirement that outweighs the cost of operating it separately.
