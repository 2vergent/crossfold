# Scope

## What Crossfold is

Most teams running services on Kubernetes already have the evidence for any incident, but it sits in three or four tools: cluster metrics in one place, traces and errors in another, deploy history in CI, and the knowledge of which endpoints make up "checkout" only in people's heads. Crossfold puts all of it in one ClickHouse database, keyed on the same service, pod, node and time, and builds its pages on joins across those sources.

Four ideas set it apart from a metrics dashboard:

1. **Evidence joins.** Infrastructure, telemetry and change history meet on the same keys, so a latency spike sits next to the node pressure, pod restarts and deploys that happened around it.
2. **A product map.** Routes are grouped into features, sub-features and flows (named user journeys). Health is reported per feature, the way users experience it, not only per service.
3. **Change is a first-class signal.** Deploys are detected from the cluster itself (image changes) and enriched with commits and PRs. Other changes, such as config edits and feature flags, go in the same stream.
4. **Time travel.** Every page can be pinned to a past moment and shows the system as it was then.

## Architecture

```
sources                  ingest                 contract          derive jobs                 serve
-------                  ------                 --------          -----------                 -----
Kubernetes API      ->   k8s collector      ->                -> rollups (1m, 1h, 1d)
OTLP traces         ->   OTLP receiver      ->  raw tables    -> availability + incidents  -> FastAPI -> React UI
Sentry (optional)   ->   Sentry adapter     ->  (schema.md)   -> deploy detection
GitHub              ->   change enricher    ->                -> feature attribution
demo generator      ->   (writes directly)  ->                -> release assessment
```

- Collectors only write the **raw contract tables** described in [schema.md](schema.md).
- Everything else is **derived** by Crossfold's own jobs, so every source, including the demo generator, goes through the same pipeline.
- Configuration (the product map, aliases, users) lives in ClickHouse too, in small `ReplacingMergeTree` tables.

Stack: Python 3.12 with FastAPI, ClickHouse 24 or newer, and a React, Vite and TypeScript frontend, shipped as one container image plus ClickHouse. `docker compose up` runs the full stack with the generator.

## v1 pages

| Area | Pages |
|---|---|
| Health | Overview, Feature health, Errors, Infra health, Downtime history |
| Delivery | Releases, Release detail, Deploy activity, Deploy impact |
| Runtime | Services, Pods, Nodes, Namespaces |
| Explore | Routes and traces, Live logs |
| Review | Monthly summary, Efficiency (right-sizing) |
| Configure | Product map editor, Dependency aliases, Users and roles |

## Not in v1

- **Alerting and paging.** Crossfold explains what happened; it does not wake anyone up.
- **Log storage.** Live log tailing only, read from the cluster on demand.
- **General metrics ingest** (Prometheus, StatsD). Infra facts come from the Kubernetes API and metrics-server.
- **Cloud billing and storage accounting.** Efficiency uses a configurable price table per node type.
- **Ticket trackers and CI vendors** beyond GitHub. Ticket IDs are parsed from commit and PR text with a configurable pattern.

Anything regional is configuration, not code: display timezone, currency and price table, retention per table.

## Build order

Each milestone ends with something that runs.

| Milestone | Delivers | Done when |
|---|---|---|
| M0 Foundation | Repo layout, schema migrations, docker compose with ClickHouse, generator writing infra facts and spans for a fictional platform | `docker compose up` fills the raw tables continuously and the TTLs recycle them |
| M1 Runtime | Rollup jobs, service availability, incident correlator; API and UI for Overview, Services, Pods, Nodes, Routes | The Overview shows a generated incident with its affected services and suspected node |
| M2 Product map | Feature, sub-feature, flow and capability model, trace-to-feature attribution, Feature health and Errors pages | A generated downstream failure shows up as the user-facing features it broke |
| M3 Delivery | Deploy detection from image changes, GitHub enrichment, per-release rollups, release impact assessment against the service's own no-deploy baseline | A generated bad deploy is flagged as a regression; a clean one is not |
| M4 Review | Time travel across all pages, Downtime history, Monthly summary, Efficiency | Pinning the UI to yesterday shows yesterday's state on every page |
| M5 Real sources and demo | k8s collector, OTLP receiver, Sentry adapter, auth (GitHub OAuth), read-only demo mode, hosted demo | A real cluster and the public demo both run on the same image |

## Open decisions

- **License.** Apache-2.0 favours adoption; AGPL-3.0 keeps hosted forks open.
- **Auth for self-hosters.** GitHub OAuth first; generic OIDC later.
