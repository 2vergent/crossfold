# Demo data generator

The public demo has no real cluster behind it. A generator simulates a fictional platform and writes the [raw contract tables](schema.md) the way real collectors would. Every rollup, incident, deploy and assessment on the demo is computed by Crossfold's own jobs from that raw data, so the demo exercises the real pipeline end to end.

## Goals

- **Tell stories, not noise.** A dashboard over pure random data looks dead. The generator runs a realistic baseline and injects scenarios (a bad deploy, a memory leak, a slow payment provider) that the pages should detect and explain.
- **Controllable.** One seed, a traffic scale and per-scenario rates set the whole run.
- **Deterministic.** Each minute is a pure function of the seed, the world file and the minute, so a restart regenerates the same past and resumes without saved state.
- **Bounded.** About 5 million spans and 160 MB a day at scale 1, sized for a single small VM with 3 days of raw retention.

## Running it

`docker compose up` starts ClickHouse, applies the schema, then runs the generator. On first start it backfills the retention window (3 days takes about 5 minutes with 4 workers), newest minutes first, then follows real time about a minute behind.

| Command | Does |
|---|---|
| `crossfold-gen run` | Fill every missing minute in the window, then follow real time |
| `crossfold-gen run --once` | Fill missing minutes and exit |
| `crossfold-gen plan --date 2026-11-09` | Print the releases, defects and scenarios planned for a day |
| `crossfold-gen preview --at 2026-11-09T19:30+01:00` | Generate one minute in memory and summarize it |
| `crossfold-gen verify --hours 24` | Check the data in ClickHouse (below) |

In compose, run them as `docker compose run --rm --no-deps generator <command>`.

## The world: Harbor Market

A fictional grocery delivery platform, defined in [harbor-market.yaml](../src/crossfold/generator/worlds/harbor-market.yaml). All names and hosts are invented; external hosts use the reserved `.example` domain.

| Kind | Members |
|---|---|
| Clusters | `harbor-prod`; `harbor-staging` (3 % of the traffic, one replica each, deploys land here first) |
| Node pools | `general` (6 nodes in prod, 3 in staging), `memory` (2 and 1) |
| Services | `gateway`, `web-bff`, `auth`, `catalog`, `search`, `pricing`, `recommendations`, `cart`, `checkout`, `payments`, `orders`, `inventory`, `delivery`, `notifications` |
| Workers | `order-worker`, `notify-worker` (consumer spans, no user) |
| Data stores | `postgres`, `redis` (StatefulSets; their CPU follows the calls made to them) |
| External APIs | `api.payments.example`, `api.maps.example`, `api.sms.example` |
| Features | Browse and search, Cart, Checkout, Order tracking, Account, Promotions |

Each service declares replicas, resources, usage (CPU per request, memory baseline) and routes. Each route declares its latency, error rates and the calls it makes. Entry routes carry a traffic weight and a feature:

```yaml
checkout:
  namespace: commerce
  replicas: 3
  resources: { req_cpu_m: 250, lim_cpu_m: 1000, req_mem_mi: 384, lim_mem_mi: 768 }
  routes:
    POST /checkouts:
      latency_ms: { p50: 30, p95: 95 }
      client_error_rate: 0.015
      client_status: 422
      errors: ["CheckoutStateError: cart changed during checkout"]
      calls:
        - { to: cart, route: "GET /carts/{id}" }
        - { to: pricing, route: "POST /quotes" }
        - { to: inventory, route: "POST /reservations" }
        - { to: payments, route: "POST /charges" }
        - { to: orders, route: "POST /orders" }
        - { to: postgres, count: 2 }
```

Calls run in order unless marked `parallel`. A call with `p` below 1 happens only sometimes. A failing call fails its caller unless it is marked `optional`, which models graceful degradation (the home page still loads without recommendations).

## How a minute is generated

1. **Traffic.** Entry requests per second are `peak_rps` times a daily profile (morning and evening peaks in the world's timezone), a weekly profile, an hourly wander and per-minute noise. Requests split across entry routes by weight. Users come from a pool of 20,000 with a skewed distribution, so a few users are naturally heavy.
2. **Traces.** Each request walks the call graph. A server span's latency is its own log-normal draw plus its calls; client spans wrap the callee's server span plus network time. Busy hours add up to about 40 % latency. Each failure carries a realistic title (`UpstreamError: payments POST /charges returned 502`, `TimeoutError: api.payments.example did not respond within 5000 ms`) and becomes an `error_event` on every service it passes through.
3. **Pods.** Requests go to ready pods, taken from a snapshot at most 15 seconds from the request. Pod CPU follows the requests the pod served; memory is a baseline plus slow drift. Restarts come from memory leaks (OOMKilled) and a small daily chance of a failed liveness probe.
4. **Nodes.** Pods are placed by a hash of their name on a schedulable node in their pool. Node usage is the system reserve plus its pods.
5. **Deploys.** Each service ships about 0.6 times per working day, at most 3 times a day: staging first, then 90 % of releases reach prod 1.5 to 5 hours later. A rollout replaces replicas one every 45 seconds, so `pod_meta` shows the image change, `span.release` switches over, and `k8s_event` records `ScalingReplicaSet`, `Scheduled`, `Started` and `Killing`.

## Scenarios

**Defects** ship with a release, as a share of all deploys, and affect only pods running that release:

| Defect | Share | What happens | Ends |
|---|---|---|---|
| `bad_deploy` | 10 % | One or two routes take 1.8 to 3.2 times longer end to end and fail 2 to 10 % more | Rolled back after 25 to 70 min |
| `memory_leak` | 4 % | Memory climbs to the limit in 35 to 95 min, then the pod is OOMKilled and restarts | Rolled back after 2.5 to 7 h |
| `n_plus_one` | 4 % | One route repeats a database or cache call 8 to 20 times | Fixed after 4 to 12 h |

**Incidents and changes** happen at a mean rate per day, in production between 07:00 and 23:00 local time:

| Scenario | Per day | What happens |
|---|---|---|
| `node_pressure` | 0.35 | A node fills its memory; its pods slow down; after 10 to 18 min some are evicted and rescheduled elsewhere |
| `dependency_slowdown` | 0.5 | An external API gets 3 to 7 times slower and times out 8 to 25 % of calls (on every cluster at once) |
| `retry_storm` | 0.3 | A downstream service fails 25 to 40 % of requests and its caller retries 3 times, multiplying the load |
| `heavy_caller` | 0.6 | One user sends 2 to 5 extra requests a second to one route for 30 to 75 min |
| `flag_flip` | 0.35 | A `change_event` enables a feature flag that adds 8 to 20 % errors on one route, then disables it |
| `config_change` | 0.8 | A harmless `change_event` (a pool size, a timeout): a negative control |
| `planned_drain` | 0.25 | A node is drained and its pods move with no user impact: a negative control |

`crossfold-gen plan --date <day>` lists what a given day holds.

## Controls

Set in `.env` (see [.env.example](../.env.example)):

| Variable | Default | Effect |
|---|---|---|
| `CROSSFOLD_GEN_SEED` | `42` | Fixes the whole run, including every schedule |
| `CROSSFOLD_GEN_TRAFFIC_SCALE` | `1.0` | Multiplies all request rates (and span volume) |
| `CROSSFOLD_GEN_NOISE` | `1.0` | Scales hourly and per-minute variance |
| `CROSSFOLD_GEN_DEPLOYS_PER_DAY` | `0.6` | Mean deploys per service per working day |
| `CROSSFOLD_GEN_SCENARIOS` | | Overrides, e.g. `bad_deploy=0.3,node_pressure=0`; `0` disables a scenario |
| `CROSSFOLD_GEN_BACKFILL_DAYS` | `3` | Days to fill on start, capped at the raw retention |
| `CROSSFOLD_GEN_WORKERS` | `4` | Processes used to backfill |

## Verification

`crossfold-gen verify` checks the data in ClickHouse and exits non-zero on any failure:

- **Completeness:** every minute of the window is present on every cluster.
- **Integrity:** every child span has its parent, one root per trace, children end within their parent, and every span's pod and release match `pod_meta`.
- **Shape:** the daily curve has a peak and a trough, volume stays within budget, and the baseline failure rate is plausible.
- **Scenarios:** each planned scenario in the window shows up where it should: bad deploys raise p95, leaks produce OOMKilled events, pressure sets the node condition, slowdowns raise the dependency's p95, drains empty the node, retry storms fail the callee, flag flips write their changes.

## Not built yet

- **Long history** (M1): days older than the raw retention will be generated thinly (1 trace in 50, with `sample_weight = 50`) into a staging database. The derive jobs will roll them up, and the staging database is then dropped, so monthly pages have history without 90 days of raw spans.
- **Live logs** (M5): a synthetic log stream per pod for the Live logs page in demo mode.
