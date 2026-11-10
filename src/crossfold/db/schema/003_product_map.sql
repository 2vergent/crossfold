-- Schema migration 003: Product map, features, sub-features, flows and trace attribution

CREATE TABLE IF NOT EXISTS crossfold.feature (
    name LowCardinality(String),
    display_name String,
    description String,
    team LowCardinality(String),
    updated_at DateTime DEFAULT now(),
    version UInt32 DEFAULT 1
)
ENGINE = ReplacingMergeTree(version)
ORDER BY name;

CREATE TABLE IF NOT EXISTS crossfold.sub_feature (
    feature LowCardinality(String),
    name LowCardinality(String),
    display_name String,
    description String,
    updated_at DateTime DEFAULT now(),
    version UInt32 DEFAULT 1
)
ENGINE = ReplacingMergeTree(version)
ORDER BY (feature, name);

CREATE TABLE IF NOT EXISTS crossfold.feature_route (
    cluster LowCardinality(String),
    service LowCardinality(String),
    method LowCardinality(String),
    route LowCardinality(String),
    feature LowCardinality(String),
    sub_feature LowCardinality(String),
    updated_at DateTime DEFAULT now(),
    version UInt32 DEFAULT 1
)
ENGINE = ReplacingMergeTree(version)
ORDER BY (cluster, service, method, route, feature);

CREATE TABLE IF NOT EXISTS crossfold.flow (
    name LowCardinality(String),
    display_name String,
    feature LowCardinality(String),
    sub_feature LowCardinality(String),
    entry_service LowCardinality(String),
    entry_route LowCardinality(String),
    entry_method LowCardinality(String),
    kind LowCardinality(String) DEFAULT 'interactive',
    updated_at DateTime DEFAULT now(),
    version UInt32 DEFAULT 1
)
ENGINE = ReplacingMergeTree(version)
ORDER BY name;

CREATE TABLE IF NOT EXISTS crossfold.trace_feature (
    trace_id String,
    started_at DateTime,
    cluster LowCardinality(String),
    root_service LowCardinality(String),
    root_route LowCardinality(String),
    feature LowCardinality(String),
    sub_feature LowCardinality(String),
    flow LowCardinality(String),
    status LowCardinality(String),
    duration_ms Float32,
    sample_weight Float32 DEFAULT 1.0
)
ENGINE = ReplacingMergeTree()
PARTITION BY toYYYYMMDD(started_at)
ORDER BY (cluster, toDate(started_at), feature, trace_id)
TTL toDateTime(started_at) + INTERVAL 3 DAY;

CREATE TABLE IF NOT EXISTS crossfold.feature_1m (
    m DateTime,
    cluster LowCardinality(String),
    feature LowCardinality(String),
    sub_feature LowCardinality(String),
    requests Float64,
    failed Float64,
    errors_5xx Float64,
    errors_4xx Float64,
    duration_sum Float64,
    latency AggregateFunction(quantilesTDigestWeighted(0.5, 0.95, 0.99), Float32, UInt32),
    users AggregateFunction(uniq, String),
    computed_at DateTime DEFAULT now()
)
ENGINE = SummingMergeTree()
PARTITION BY toYYYYMMDD(m)
ORDER BY (cluster, feature, sub_feature, m)
TTL toDateTime(m) + INTERVAL 14 DAY;
