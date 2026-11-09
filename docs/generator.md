# Demo data generator

The public demo has no real cluster behind it. A generator simulates a fictional platform and writes the [raw contract tables](schema.md) the way real collectors would. Every rollup, incident, deploy and assessment on the demo is computed by Crossfold's own jobs from that raw data, so the demo exercises the real pipeline end to end.

## Goals

- **Tell stories, not noise.** A dashboard over pure random data looks dead. The generator runs a realistic baseline and injects scenarios (a bad deploy, a memory leak, a slow payment provider) that the pages should detect and explain.
- **Controllable.** One seed, a traffic scale and per-scenario rates set the whole run.
- **Deterministic.** Each minute is a pure function of the seed and the minute, so a restart regenerates the same past and resumes without saved state.
- **Bounded.** About 5 million spans a day at scale 1, sized for a single small VM with 3 days of raw retention.

## The world: Harbor Market

A fictional grocery delivery platform, defined in `generator/world.yaml`. All names and hosts are invented; external hosts use the reserved `.example` domain.

| Kind | Members |
|---|---|
| Clusters | `harbor-prod`, `harbor-staging` (lower traffic, deploys land here first) |
| Node pools | `general` (6 nodes), `memory` (2 nodes) |
| Services | `gateway`, `web-bff`, `auth`, `catalog`, `search`, `pricing`, `cart`, `checkout`, `payments`, `orders`, `inventory`, `delivery`, `notifications`, `recommendations` |
| Workers | `order-worker`, `notify-worker` |
| External | `postgres`, `redis`, `payments.example` (card provider), `maps.example`, `sms.example` |
| Features | Browse and search, Cart, Checkout, Payments, Order tracking, Account, Promotions |

Each service declares its replicas, requests and limits, and routes. Each route declares its traffic weight, latency profile and the calls it makes:

```yaml
services:
  checkout:
    replicas: 3
    resources: { req_cpu_m: 250, req_mem_mi: 384, lim_mem_mi: 768 }
    routes:
      POST /checkout:
        weight: 4
        latency_ms: { p50: 120, p95: 380 }
        calls:
          - { to: cart,     route: "GET /cart/{id}" }
          - { to: pricing,  route: "POST /quote" }
          - { to: payments, route: "POST /charges", p: 0.97 }
          - { to: postgres, count: 3 }
        feature: Checkout
```

## How a minute is generated

1. **Traffic.** Entry requests per second follow a daily curve (morning and evening peaks in the world's timezone), a weekly curve and per-minute log-normal noise, times `traffic_scale`. Requests split across entry routes by weight. Users come from a fixed pool with a Zipf distribution, so a few heavy users exist naturally.
2. **Traces.** Each request walks the call graph. A span's latency is its own log-normal draw plus its children's (sequential calls add, parallel calls take the max). A failed child fails the parent with a configured probability, or triggers a retry.
3. **Pods.** Requests are balanced across a service's ready pods. Pod CPU tracks its request rate; memory is a baseline plus slow drift. A pod whose memory crosses its limit is OOMKilled and restarts, with matching `k8s_event` rows.
4. **Nodes.** Node usage is the sum of its pods. Pods are placed on nodes at creation and keep their node until replaced.
5. **Deploys.** Each service ships 0 to 3 times on a working day: staging first, then prod some hours later. A rollout replaces pods one by one with a new image tag, so `pod_meta` shows the image change and `span.release` switches over. Most deploys are clean, which gives the release assessment its negative controls.

## Scenarios

Each scenario type has a daily rate, and the day's schedule is drawn from the seed. Each perturbs the baseline in a way one or more pages should catch.

| Scenario | What happens | Should surface on |
|---|---|---|
| `bad_deploy` | A new release raises latency and errors on some routes, then rolls back after a while | Deploy impact, Release detail, Overview |
| `memory_leak` | A release leaks memory per request until pods OOM and restart | Infra health, Pods, Efficiency |
| `node_pressure` | One node runs out of memory; its pods slow down and some are evicted | Incidents with the node as suspected root |
| `dependency_slowdown` | `payments.example` slows down and times out, with no deploy involved | Feature health (Checkout, Payments), Errors |
| `retry_storm` | A caller retries failed calls, multiplying load on a downstream service | Routes, Errors |
| `heavy_caller` | One user floods one route for an hour | Heavy callers |
| `n_plus_one` | A release adds repeated calls inside a loop | Route traces |
| `flag_flip` | A `change_event` turns on a feature flag that raises errors on one feature | Overview timeline, Feature health |
| `planned_drain` | A node is drained and pods move, with no user impact | Negative control: no incident should open |

## Controls

| Setting | Default | Effect |
|---|---|---|
| `seed` | `42` | Fixes the whole run, including scenario schedules |
| `traffic_scale` | `1.0` | Multiplies all request rates |
| `noise` | `1.0` | Scales per-minute variance |
| `deploys_per_day` | `1.5` | Mean deploys per service per working day |
| `scenarios.<name>.per_day` | varies | Rate of each scenario type; `0` disables it |
| `history_days` | `90` | How far back the first start backfills |
| `history_sample_weight` | `50` | Sampling for backfilled days older than the raw retention |

## Startup and history

On first start the generator fills history, then follows real time:

- **Older than the raw retention** (default: days 4 to 90): generated at a thin sampling rate (1 trace in 50, with `sample_weight = 50`) into a staging database with no TTLs. Crossfold's derive jobs run against it one day at a time, filling the hourly and daily rollups and incidents, and the staging database is dropped afterwards. Monthly and long-range pages then have history without storing 90 days of raw spans.
- **Inside the raw retention** (last 3 days): generated at full fidelity straight into the raw tables.
- **Live**: a new minute every 60 seconds, written in batches.

Because each minute is deterministic, a restart redoes only the gap since the last minute found in ClickHouse.

## Live logs

The demo can't tail real pods. The generator exposes a synthetic log stream per pod (request lines, plus warnings and stack traces that match the active scenarios) for the Live logs page to read in demo mode.
