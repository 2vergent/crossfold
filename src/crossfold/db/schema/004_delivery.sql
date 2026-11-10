-- 004_delivery.sql: Deploys, release performance assessment, and GitHub enrichment

CREATE TABLE IF NOT EXISTS crossfold.deploy (
    cluster              LowCardinality(String),
    service              LowCardinality(String),
    release              LowCardinality(String),
    image                String,
    deployed_at          DateTime,
    finished_at          Nullable(DateTime),
    replaced_release     LowCardinality(String),
    reverted_at          Nullable(DateTime),
    status               LowCardinality(String), -- active, replaced, reverted
    
    -- GitHub enrichment
    git_commit           String,
    git_pr               UInt32,
    git_branch           LowCardinality(String),
    git_author           LowCardinality(String),
    git_title            String,
    
    -- Assessment against service baseline
    status_assessment    LowCardinality(String), -- clean, regression, insufficient_data
    score                Float32,
    baseline_requests    Float64,
    baseline_error_rate  Float32,
    baseline_p95         Float32,
    release_requests     Float64,
    release_error_rate   Float32,
    release_p95          Float32,
    error_factor         Float32,
    p95_factor           Float32,
    summary              String,
    reasons              Array(String),
    incident_id          String,
    
    computed_at          DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(deployed_at)
ORDER BY (cluster, service, release, deployed_at)
TTL deployed_at + INTERVAL 400 DAY;

-- Per-release hourly rollup
CREATE TABLE IF NOT EXISTS crossfold.release_1h (
    cluster       LowCardinality(String),
    service       LowCardinality(String),
    release       LowCardinality(String),
    h             DateTime,
    requests      Float64,
    failed        Float64,
    duration_sum  Float64,
    latency       AggregateFunction(quantilesTDigestWeighted(0.5, 0.95, 0.99), Float32, UInt32),
    users         AggregateFunction(uniq, String),
    computed_at   DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(computed_at)
PARTITION BY toYYYYMM(h)
ORDER BY (cluster, service, release, h)
TTL h + INTERVAL 400 DAY;
