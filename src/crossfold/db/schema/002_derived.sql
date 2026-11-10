-- Derived tables: built by Crossfold's own jobs from the raw contract tables.
-- Shapes may change between releases; nothing outside Crossfold should write them.

-- Per-minute route traffic from server and consumer spans, one row per (route, release, minute).
-- Counts are weighted by sample_weight; latency and users are mergeable states.
CREATE TABLE IF NOT EXISTS crossfold.txn_1m (
    m             DateTime,
    cluster       LowCardinality(String),
    environment   LowCardinality(String),
    service       LowCardinality(String),
    route         LowCardinality(String),
    method        LowCardinality(String),
    kind          LowCardinality(String),
    release       LowCardinality(String),
    requests      Float64,
    roots         Float64,
    failed        Float64,
    errors_5xx    Float64,
    errors_4xx    Float64,
    duration_sum  Float64,
    latency       AggregateFunction(quantilesTDigestWeighted(0.5, 0.95, 0.99), Float32, UInt32),
    users         AggregateFunction(uniq, String),
    computed_at   DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMMDD(m)
ORDER BY (cluster, service, route, method, kind, release, m)
TTL m + INTERVAL 90 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Per-minute outbound calls from client spans: service to service, and to external hosts.
CREATE TABLE IF NOT EXISTS crossfold.edge_1m (
    m             DateTime,
    cluster       LowCardinality(String),
    service       LowCardinality(String),
    peer_service  LowCardinality(String),
    peer_host     LowCardinality(String),
    route         LowCardinality(String),
    method        LowCardinality(String),
    release       LowCardinality(String),
    calls         Float64,
    failed        Float64,
    duration_sum  Float64,
    latency       AggregateFunction(quantilesTDigestWeighted(0.5, 0.95, 0.99), Float32, UInt32),
    computed_at   DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMMDD(m)
ORDER BY (cluster, service, peer_host, route, method, release, m)
TTL m + INTERVAL 90 DAY
SETTINGS ttl_only_drop_parts = 1;

CREATE TABLE IF NOT EXISTS crossfold.error_1m (
    m            DateTime,
    cluster      LowCardinality(String),
    service      LowCardinality(String),
    release      LowCardinality(String),
    route        LowCardinality(String),
    fingerprint  String,
    title        String,
    level        LowCardinality(String),
    events       Float64,
    users        AggregateFunction(uniq, String),
    computed_at  DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMMDD(m)
ORDER BY (cluster, service, fingerprint, route, release, m)
TTL m + INTERVAL 90 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Desired, present and ready pods per workload per minute, plus restarts seen in that minute.
CREATE TABLE IF NOT EXISTS crossfold.availability_1m (
    m            DateTime,
    cluster      LowCardinality(String),
    namespace    LowCardinality(String),
    workload     LowCardinality(String),
    kind         LowCardinality(String),
    desired      UInt16,
    present      UInt16,
    ready        UInt16,
    restarts     UInt16,
    ooms         UInt16,
    evictions    UInt16,
    computed_at  DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(m)
ORDER BY (cluster, namespace, workload, m)
TTL m + INTERVAL 400 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Pod and node usage per 5 minutes, kept long after the raw samples expire.
CREATE TABLE IF NOT EXISTS crossfold.pod_usage_5m (
    m            DateTime,
    cluster      LowCardinality(String),
    namespace    LowCardinality(String),
    workload     LowCardinality(String),
    pod          String,
    node         LowCardinality(String),
    image        LowCardinality(String),
    cpu_avg_m    Float32,
    cpu_max_m    Float32,
    mem_avg_mi   Float32,
    mem_max_mi   Float32,
    req_cpu_m    UInt32,
    req_mem_mi   UInt32,
    lim_cpu_m    UInt32,
    lim_mem_mi   UInt32,
    restarts     UInt16,
    computed_at  DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(m)
ORDER BY (cluster, namespace, workload, pod, m)
TTL m + INTERVAL 400 DAY
SETTINGS ttl_only_drop_parts = 1;

CREATE TABLE IF NOT EXISTS crossfold.node_usage_5m (
    m              DateTime,
    cluster        LowCardinality(String),
    node           LowCardinality(String),
    pool           LowCardinality(String),
    instance_type  LowCardinality(String),
    cpu_avg_m      Float32,
    cpu_max_m      Float32,
    mem_avg_mi     Float32,
    mem_max_mi     Float32,
    cpu_alloc_m    UInt32,
    mem_alloc_mi   UInt32,
    pressure_min   UInt8,
    computed_at    DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(m)
ORDER BY (cluster, node, m)
TTL m + INTERVAL 400 DAY
SETTINGS ttl_only_drop_parts = 1;

-- Correlated incidents with their ranked evidence; recomputed in place over a trailing window.
CREATE TABLE IF NOT EXISTS crossfold.incident (
    id                 String,
    cluster            LowCardinality(String),
    started_at         DateTime,
    ended_at           DateTime,
    status             LowCardinality(String),
    severity           LowCardinality(String),
    signal             LowCardinality(String),
    origin_kind        LowCardinality(String),
    origin_service     LowCardinality(String),
    affected_services  Array(LowCardinality(String)),
    affected_routes    Array(String),
    root_kind          LowCardinality(String),
    root_summary       String,
    evidence_json      String,
    symptoms_json      String,
    computed_at        DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(started_at)
ORDER BY (cluster, id)
TTL started_at + INTERVAL 400 DAY;

-- Progress of each derive job per scope (usually a cluster).
CREATE TABLE IF NOT EXISTS crossfold.job_state (
    job         LowCardinality(String),
    scope       String,
    watermark   DateTime,
    updated_at  DateTime64(3) DEFAULT now64(3)
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (job, scope);
