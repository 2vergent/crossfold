"""Rollups from raw tables into per-minute and per-5-minute derived tables."""

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE

# Every statement reads one cluster's raw rows in [a, b) and rewrites the matching derived rows.
WINDOW = "cluster = {c:String} AND ts >= toDateTime({a:UInt32}) AND ts < toDateTime({b:UInt32})"
LATENCY_STATE = (
    "quantilesTDigestWeightedState(0.5, 0.95, 0.99)(duration_ms, toUInt32(greatest(1, round(sample_weight))))"
)

STATEMENTS: dict[str, str] = {
    "txn_1m": f"""
        INSERT INTO {{db}}.txn_1m (m, cluster, environment, service, route, method, kind, release, requests,
                                   roots, failed, errors_5xx, errors_4xx, duration_sum, latency, users)
        SELECT toStartOfMinute(ts) AS m, cluster, any(environment), service, route, http_method AS method, kind,
               release, sum(sample_weight), sumIf(sample_weight, is_trace_root = 1),
               sumIf(sample_weight, status = 'error'), sumIf(sample_weight, http_status >= 500),
               sumIf(sample_weight, http_status >= 400 AND http_status < 500), sum(duration_ms * sample_weight),
               {LATENCY_STATE}, uniqStateIf(user_id, user_id != '')
        FROM {{raw}}.span FINAL
        WHERE {WINDOW} AND kind IN ('server', 'consumer')
        GROUP BY m, cluster, service, route, method, kind, release""",
    "edge_1m": f"""
        INSERT INTO {{db}}.edge_1m (m, cluster, service, peer_service, peer_host, route, method, release, calls,
                                    failed, duration_sum, latency)
        SELECT toStartOfMinute(ts) AS m, cluster, service, peer_service, peer_host, route, http_method AS method,
               release, sum(sample_weight), sumIf(sample_weight, status = 'error'),
               sum(duration_ms * sample_weight), {LATENCY_STATE}
        FROM {{raw}}.span FINAL
        WHERE {WINDOW} AND kind = 'client'
        GROUP BY m, cluster, service, peer_service, peer_host, route, method, release""",
    "error_1m": f"""
        INSERT INTO {{db}}.error_1m (m, cluster, service, release, route, fingerprint, title, level, events, users)
        SELECT toStartOfMinute(ts) AS m, cluster, service, release, route, fingerprint, any(title), any(level),
               sum(sample_weight), uniqStateIf(user_id, user_id != '')
        FROM {{raw}}.error_event FINAL
        WHERE {WINDOW}
        GROUP BY m, cluster, service, release, route, fingerprint""",
    "availability_1m": """
        INSERT INTO {db}.availability_1m (m, cluster, namespace, workload, kind, desired, present, ready,
                                          restarts, ooms, evictions)
        WITH pods AS (
            SELECT DISTINCT namespace, pod, workload FROM {raw}.pod_meta
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) - 120 AND ts < toDateTime({b:UInt32}) + 120
        )
        SELECT w.m, w.cluster, w.namespace, w.workload, w.kind, w.desired, p.present, p.ready,
               r.restarts, r.ooms, e.evictions
        FROM (
            SELECT toStartOfMinute(ts) AS m, cluster, namespace, name AS workload, argMax(kind, ts) AS kind,
                   argMax(replicas_desired, ts) AS desired
            FROM {raw}.workload_state FINAL
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) AND ts < toDateTime({b:UInt32})
            GROUP BY m, cluster, namespace, workload
        ) AS w
        LEFT JOIN (
            SELECT toStartOfMinute(ts) AS m, namespace, workload, toUInt16(count()) AS present,
                   toUInt16(countIf(ready_containers > 0)) AS ready
            FROM {raw}.pod_meta FINAL
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) AND ts < toDateTime({b:UInt32})
            GROUP BY m, namespace, workload
        ) AS p ON p.m = w.m AND p.namespace = w.namespace AND p.workload = w.workload
        LEFT JOIN (
            SELECT toStartOfMinute(last_restart_at) AS m, namespace, workload,
                   toUInt16(uniqExact(pod)) AS restarts,
                   toUInt16(uniqExactIf(pod, last_restart_reason = 'OOMKilled')) AS ooms
            FROM {raw}.pod_meta FINAL
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) AND ts < toDateTime({b:UInt32}) + 120
              AND last_restart_at >= toDateTime({a:UInt32}) AND last_restart_at < toDateTime({b:UInt32})
            GROUP BY m, namespace, workload
        ) AS r ON r.m = w.m AND r.namespace = w.namespace AND r.workload = w.workload
        LEFT JOIN (
            SELECT toStartOfMinute(ev.ts) AS m, ev.namespace AS namespace, pods.workload AS workload,
                   toUInt16(count()) AS evictions
            FROM {raw}.k8s_event AS ev FINAL
            INNER JOIN pods ON pods.namespace = ev.namespace AND pods.pod = ev.involved_name
            WHERE ev.cluster = {c:String} AND ev.ts >= toDateTime({a:UInt32}) AND ev.ts < toDateTime({b:UInt32})
              AND ev.reason = 'Evicted'
            GROUP BY m, namespace, workload
        ) AS e ON e.m = w.m AND e.namespace = w.namespace AND e.workload = w.workload""",
    "pod_usage_5m": """
        INSERT INTO {db}.pod_usage_5m (m, cluster, namespace, workload, pod, node, image, cpu_avg_m, cpu_max_m,
                                       mem_avg_mi, mem_max_mi, req_cpu_m, req_mem_mi, lim_cpu_m, lim_mem_mi,
                                       restarts)
        SELECT toStartOfFiveMinutes(s.ts) AS m, s.cluster AS cluster, s.namespace AS namespace,
               any(meta.workload), s.pod AS pod, any(s.node), any(meta.image), avg(s.cpu_m), max(s.cpu_m),
               avg(s.mem_mi), max(s.mem_mi), any(meta.req_cpu_m), any(meta.req_mem_mi), any(meta.lim_cpu_m),
               any(meta.lim_mem_mi), max(s.restarts)
        FROM {raw}.pod_sample AS s FINAL
        LEFT JOIN (
            SELECT namespace, pod, argMax(workload, ts) AS workload, argMax(image, ts) AS image,
                   argMax(req_cpu_m, ts) AS req_cpu_m, argMax(req_mem_mi, ts) AS req_mem_mi,
                   argMax(lim_cpu_m, ts) AS lim_cpu_m, argMax(lim_mem_mi, ts) AS lim_mem_mi
            FROM {raw}.pod_meta FINAL
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) - 60 AND ts < toDateTime({b:UInt32})
            GROUP BY namespace, pod
        ) AS meta ON meta.namespace = s.namespace AND meta.pod = s.pod
        WHERE s.cluster = {c:String} AND s.ts >= toDateTime({a:UInt32}) AND s.ts < toDateTime({b:UInt32})
        GROUP BY m, cluster, namespace, pod""",
    "node_usage_5m": """
        INSERT INTO {db}.node_usage_5m (m, cluster, node, pool, instance_type, cpu_avg_m, cpu_max_m, mem_avg_mi,
                                        mem_max_mi, cpu_alloc_m, mem_alloc_mi, pressure_min)
        SELECT toStartOfFiveMinutes(s.ts) AS m, s.cluster AS cluster, s.node AS node, any(meta.pool),
               any(meta.instance_type), avg(s.cpu_m), max(s.cpu_m), avg(s.mem_mi), max(s.mem_mi),
               any(meta.cpu_alloc_m), any(meta.mem_alloc_mi), toUInt8(max(meta.pressure))
        FROM {raw}.node_sample AS s FINAL
        LEFT JOIN (
            SELECT toStartOfFiveMinutes(ts) AS m5, node, any(pool) AS pool, any(instance_type) AS instance_type,
                   any(cpu_alloc_m) AS cpu_alloc_m, any(mem_alloc_mi) AS mem_alloc_mi,
                   sum(mem_pressure) AS pressure
            FROM {raw}.node_meta FINAL
            WHERE cluster = {c:String} AND ts >= toDateTime({a:UInt32}) AND ts < toDateTime({b:UInt32})
            GROUP BY m5, node
        ) AS meta ON meta.node = s.node AND meta.m5 = toStartOfFiveMinutes(s.ts)
        WHERE s.cluster = {c:String} AND s.ts >= toDateTime({a:UInt32}) AND s.ts < toDateTime({b:UInt32})
        GROUP BY m, cluster, node""",
}


def run_rollups(client: Client, cluster: str, a: int, b: int, db: str = DATABASE, raw_db: str = DATABASE) -> None:
    """Rebuild every rollup for one cluster over [a, b), both aligned to the minute.

    5-minute tables start from the bucket containing a; a partial last bucket is rewritten on the next pass.
    """
    if a % 60 or b % 60:
        raise ValueError(f"rollup windows must align to the minute, got [{a}, {b})")
    for name, sql in STATEMENTS.items():
        start = a - a % 300 if name.endswith("_5m") else a
        params = {"c": cluster, "a": start, "b": b}
        client.command(sql.replace("{db}", db).replace("{raw}", raw_db), parameters=params)
