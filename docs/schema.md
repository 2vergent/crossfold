# Data contract

Crossfold's tables fall into three layers. Only the first is a contract: anything that writes those tables correctly (a collector, an adapter, the demo generator) gets every page for free.

| Layer | Written by | Examples |
|---|---|---|
| **Raw** | Collectors and the generator | `pod_sample`, `span`, `error_event`, `change_event` |
| **Derived** | Crossfold's own jobs | `txn_1m`, `incident`, `deploy`, `trace_feature` |
| **Config** | The UI and API | `feature`, `flow`, `dep_alias`, `app_user` |

DDL for the raw layer: [src/crossfold/db/schema/001_raw.sql](../src/crossfold/db/schema/001_raw.sql).

## Conventions

- **`cluster` on every raw row.** One Crossfold instance can watch several clusters; nothing assumes there is only one.
- **Keys are names, not ids.** `service`, `namespace`, `pod` and `node` are the strings Kubernetes and the tracer report. `service` in telemetry must equal the `workload` name in `pod_meta`; that equality is what joins the two worlds. A dependency alias table maps the exceptions.
- **Upserts by `ReplacingMergeTree`.** Collectors may re-send a window after a restart; duplicates collapse at merge time, and derive jobs read with `FINAL` where it matters.
- **Daily partitions with `ttl_only_drop_parts`.** Retention drops whole days, which is cheap and makes TTLs safe to shorten (the demo runs raw tables at 3 days).
- **Weighted counts.** `span.sample_weight` and `error_event.sample_weight` are `1 / sampling rate`. Every request, error and user count in derived tables is a weighted sum, so sampled sources and the generator's thin historical backfill both produce correct totals.

## Raw tables

### Infrastructure

| Table | Grain | Purpose |
|---|---|---|
| `node_sample` | node per 30 s | CPU and memory usage from metrics-server |
| `pod_sample` | pod per 30 s | CPU, memory and restart count |
| `pod_meta` | pod per 60 s | Owner workload, node, image, phase, requests and limits, last restart reason |
| `node_meta` | node per 60 s | Pool, instance type, readiness and pressure conditions, allocatable capacity |
| `workload_state` | workload per 60 s | Desired vs ready replicas, rollout generation |
| `k8s_event` | event uid | Kubernetes events (OOMKilled, BackOff, FailedScheduling, ...) |

### Application telemetry

**`span`** holds two kinds of span, which is all the analysis needs:

- `kind = 'server'`: one per request a service handles, with `route` as the templated path (`/orders/{id}`), `http_status`, `status` and `duration_ms`. `is_trace_root = 1` on the first span of a trace, which is the request the user actually made.
- `kind = 'client'`: one per outbound call, with `peer_service` set when the callee is a known service and `peer_host` otherwise (databases, third-party APIs). These spans build the dependency graph.

Internal spans (middleware, ORM, function-level) are dropped at ingest. They add volume without feeding any page.

**`error_event`** holds application errors grouped by `fingerprint` (the stable identity of an error, like a Sentry issue), with `trace_id` when the error happened inside a traced request. `event_id` identifies one occurrence, so a batch sent twice collapses instead of double counting.

| Source | Mapping |
|---|---|
| OpenTelemetry | `SERVER` and `CLIENT` spans; `service.name`, `k8s.pod.name`, `service.version` and `http.route` resource and span attributes; exception events become `error_event` rows |
| Sentry | Transactions become server spans, `http.client` spans become client spans, issues become fingerprints |

### Changes

**`change_event`** records changes the cluster can't see: config edits, feature flag flips, database migrations, manual scaling. `kind` says which. Image rollouts are **not** written here; Crossfold detects them from `pod_meta` image changes, so deploy history works with no CI integration at all.

## Derived tables

Built by Crossfold's jobs from the raw layer. Their shape may change between releases; nothing outside Crossfold should write them.

| Group | Tables | Built from |
|---|---|---|
| Per-minute rollups | `txn_1m` (route traffic, errors, p50/p95/p99), `edge_1m` (calls between services and to external hosts), `error_1m` | `span`, `error_event` |
| Availability | `service_availability_1m` (pods present, ready, outage flag), `incident` (correlated outages with a suspected root: node, deploy or dependency) | `pod_meta`, `workload_state`, `node_meta`, `k8s_event` |
| Traces | `trace_summary` (one row per trace: root route, fan-out, slowest child), `trace_feature` and `trace_flow` (which feature and flow each trace served) | `span` plus the product map |
| Deploys | `deploy` (one row per image rollout), `release_txn_1h`, `release_error_1h`, `release_pod_1h` (traffic, errors and resources per image per hour), `deploy_assessment`, `deploy_diff` and `commit` (from GitHub) | `pod_meta`, the rollups, GitHub |
| Long-term | `route_1d`, `feature_1d`, `flow_1d` | The rollups, rebuilt per day while the raw data still exists |

## Config tables

| Table | Holds |
|---|---|
| `feature`, `sub_feature`, `feature_route` | The product map: routes grouped into features and sub-features |
| `flow` | Named user journeys: an entry route plus the downstream hops that fingerprint it |
| `capability`, `capability_route` | Shared internal contracts (token issue, account lookup) that many flows depend on |
| `dep_alias` | Display names for raw hosts and IPs |
| `suppression_rule` | Known noise hidden from lists |
| `project`, `project_member` | Team ownership of services |
| `app_user`, `app_session`, `audit_log` | Access control and an audit trail of config edits |
| `annotation` | Notes pinned to a time range |

Config rows are tombstoned (`deleted = 1` with a newer `version`), never hard-deleted, so time travel can show the product map as it was.

## Default retention

| Data | Default | Demo |
|---|---|---|
| `span`, `error_event` | 7 days | 3 days |
| Infra samples and metadata | 30 days | 3 days |
| Per-minute rollups | 90 days | 90 days |
| Hourly and daily rollups, incidents, deploys | 400 days | 400 days |
