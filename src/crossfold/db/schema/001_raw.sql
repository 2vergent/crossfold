-- Raw contract tables: the only tables collectors and the demo generator write.
-- Retention below is the default; deployments override it per table.

CREATE DATABASE IF NOT EXISTS crossfold;

-- ---------------------------------------------------------------------------
-- Infrastructure facts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS crossfold.node_sample (
    ts        DateTime,
    cluster   LowCardinality(String),
    node      LowCardinality(String),
    cpu_m     UInt32,
    cpu_pct   UInt8,
    mem_mi    UInt32,
    mem_pct   UInt8
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, node, ts)
TTL ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

CREATE TABLE IF NOT EXISTS crossfold.pod_sample (
    ts         DateTime,
    cluster    LowCardinality(String),
    namespace  LowCardinality(String),
    pod        String,
    node       LowCardinality(String),
    cpu_m      UInt32,
    mem_mi     UInt32,
    restarts   UInt16
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, namespace, pod, ts)
TTL ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

-- One row per pod per metadata poll; image changes here are how deploys are detected.
CREATE TABLE IF NOT EXISTS crossfold.pod_meta (
    ts                   DateTime,
    cluster              LowCardinality(String),
    namespace            LowCardinality(String),
    pod                  String,
    workload             LowCardinality(String),
    owner_kind           LowCardinality(String),
    owner_name           LowCardinality(String),
    node                 LowCardinality(String),
    image                LowCardinality(String),
    phase                LowCardinality(String),
    created_at           DateTime,
    req_cpu_m            UInt32,
    req_mem_mi           UInt32,
    lim_cpu_m            UInt32,
    lim_mem_mi           UInt32,
    containers           UInt8,
    ready_containers     UInt8,
    last_restart_reason  LowCardinality(String),
    last_restart_at      Nullable(DateTime)
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, namespace, pod, ts)
TTL ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

CREATE TABLE IF NOT EXISTS crossfold.node_meta (
    ts               DateTime,
    cluster          LowCardinality(String),
    node             LowCardinality(String),
    pool             LowCardinality(String),
    instance_type    LowCardinality(String),
    ready            UInt8,
    mem_pressure     UInt8,
    disk_pressure    UInt8,
    pid_pressure     UInt8,
    cpu_alloc_m      UInt32,
    mem_alloc_mi     UInt32,
    pods_alloc       UInt16,
    kubelet_version  LowCardinality(String),
    created_at       DateTime
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, node, ts)
TTL ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Declared vs observed replicas for Deployments and StatefulSets.
CREATE TABLE IF NOT EXISTS crossfold.workload_state (
    ts                   DateTime,
    cluster              LowCardinality(String),
    namespace            LowCardinality(String),
    kind                 LowCardinality(String),
    name                 LowCardinality(String),
    replicas_desired     UInt16,
    replicas_ready       UInt16,
    replicas_available   UInt16,
    replicas_updated     UInt16,
    generation           UInt32,
    observed_generation  UInt32
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, namespace, kind, name, ts)
TTL ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Kubernetes events, keyed by uid; the newest snapshot of each event wins.
CREATE TABLE IF NOT EXISTS crossfold.k8s_event (
    uid            String,
    ts             DateTime,
    cluster        LowCardinality(String),
    first_ts       DateTime,
    last_ts        DateTime,
    namespace      LowCardinality(String),
    involved_kind  LowCardinality(String),
    involved_name  String,
    reason         LowCardinality(String),
    type           LowCardinality(String),
    message        String,
    count          UInt32
) ENGINE = ReplacingMergeTree(ts)
PARTITION BY toYYYYMMDD(last_ts)
ORDER BY (cluster, uid)
TTL last_ts + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1;

-- ---------------------------------------------------------------------------
-- Application telemetry
-- ---------------------------------------------------------------------------

-- Server spans (one per request a service handles) and client spans (calls it makes).
-- sample_weight is 1 / sampling rate; every count derived from spans multiplies by it.
CREATE TABLE IF NOT EXISTS crossfold.span (
    ts              DateTime64(3)          CODEC(Delta, ZSTD(3)),
    cluster         LowCardinality(String),
    environment     LowCardinality(String),
    trace_id        FixedString(32)        CODEC(ZSTD(6)),
    span_id         FixedString(16)        CODEC(ZSTD(6)),
    parent_span_id  String                 CODEC(ZSTD(6)),
    kind            LowCardinality(String),
    is_trace_root   UInt8,
    service         LowCardinality(String),
    pod             LowCardinality(String),
    release         LowCardinality(String),
    route           LowCardinality(String),
    http_method     LowCardinality(String),
    http_status     UInt16,
    status          LowCardinality(String),
    duration_ms     Float32                CODEC(Gorilla, ZSTD(1)),
    peer_service    LowCardinality(String),
    peer_host       LowCardinality(String),
    user_id         String                 CODEC(ZSTD(6)),
    sample_weight   Float32 DEFAULT 1
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, service, ts, trace_id, span_id)
TTL toDateTime(ts) + INTERVAL 7 DAY
SETTINGS ttl_only_drop_parts = 1;

CREATE INDEX IF NOT EXISTS idx_span_trace ON crossfold.span (trace_id) TYPE bloom_filter GRANULARITY 4;

-- Error events grouped by fingerprint; trace_id links an error to its request when known.
-- event_id is unique per occurrence so a re-sent batch collapses instead of double counting.
CREATE TABLE IF NOT EXISTS crossfold.error_event (
    ts             DateTime64(3)          CODEC(Delta, ZSTD(3)),
    event_id       FixedString(32)        CODEC(ZSTD(6)),
    cluster        LowCardinality(String),
    environment    LowCardinality(String),
    service        LowCardinality(String),
    pod            LowCardinality(String),
    release        LowCardinality(String),
    route          LowCardinality(String),
    trace_id       String                 CODEC(ZSTD(6)),
    fingerprint    String,
    title          String,
    level          LowCardinality(String),
    user_id        String                 CODEC(ZSTD(6)),
    sample_weight  Float32 DEFAULT 1
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (cluster, service, ts, fingerprint, event_id)
TTL toDateTime(ts) + INTERVAL 7 DAY
SETTINGS ttl_only_drop_parts = 1;

-- ---------------------------------------------------------------------------
-- Changes
-- ---------------------------------------------------------------------------

-- Changes not visible in the cluster itself: config edits, feature flags, migrations, manual actions.
-- Image rollouts are not written here; they are detected from pod_meta.
CREATE TABLE IF NOT EXISTS crossfold.change_event (
    ts         DateTime,
    cluster    LowCardinality(String),
    kind       LowCardinality(String),
    target     LowCardinality(String),
    summary    String,
    ref        String,
    author     String,
    source     LowCardinality(String)
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (cluster, ts, kind, target, summary)
TTL ts + INTERVAL 400 DAY;
