"""Pods, nodes and namespaces as they were at the window end, with usage over the window."""

from fastapi import APIRouter, Depends, HTTPException, Query

from crossfold.api.core import Window, num, one, rows, window

router = APIRouter()

SNAPSHOT_S = 180  # a snapshot older than this before `at` no longer describes `at`


def _snapshot_ts(w: Window, table: str) -> int:
    found = one(
        f"SELECT toUInt32(max(ts)) AS snap FROM {{db}}.{table} WHERE cluster = {{c:String}} "
        "AND ts <= toDateTime({t1:UInt32}) AND ts > toDateTime({t1:UInt32}) - {snap:UInt32}",
        **w.params(snap=SNAPSHOT_S),
    )
    ts = int(found.get("snap") or 0)
    if not ts:
        raise HTTPException(404, "No infrastructure snapshot near this time; raw samples may have expired")
    return ts


def pod_rows(w: Window, where: str = "1", **extra) -> list[dict]:
    snap = _snapshot_ts(w, "pod_meta")
    return rows(
        f"""
        SELECT m.namespace AS namespace, m.pod AS pod, m.workload AS workload, m.owner_kind AS owner_kind,
               m.node AS node, m.image AS image, m.phase AS phase, toUInt32(m.created_at) AS created_at,
               m.req_cpu_m AS req_cpu_m, m.lim_cpu_m AS lim_cpu_m, m.req_mem_mi AS req_mem_mi,
               m.lim_mem_mi AS lim_mem_mi, m.ready_containers > 0 AS ready,
               m.last_restart_reason AS last_restart_reason,
               toUInt32(ifNull(m.last_restart_at, toDateTime(0))) AS last_restart_at,
               s.cpu_m AS cpu_m, s.mem_mi AS mem_mi, s.restarts AS restarts
        FROM {{db}}.pod_meta AS m FINAL
        LEFT JOIN (
            SELECT namespace, pod, argMax(cpu_m, ts) AS cpu_m, argMax(mem_mi, ts) AS mem_mi,
                   argMax(restarts, ts) AS restarts
            FROM {{db}}.pod_sample
            WHERE cluster = {{c:String}} AND ts <= toDateTime({{snap:UInt32}}) + 60
              AND ts > toDateTime({{snap:UInt32}}) - 120
            GROUP BY namespace, pod
        ) AS s ON s.namespace = m.namespace AND s.pod = m.pod
        WHERE m.cluster = {{c:String}} AND m.ts = toDateTime({{snap:UInt32}}) AND {where}
        ORDER BY m.namespace, m.workload, m.pod""",
        **w.params(snap=snap, **extra),
    )


@router.get("/pods")
def list_pods(
    w: Window = Depends(window),
    namespace: str | None = Query(None),
    workload: str | None = Query(None),
    node: str | None = Query(None),
):
    where = ["1"]
    if namespace:
        where.append("m.namespace = {ns:String}")
    if workload:
        where.append("m.workload = {wl:String}")
    if node:
        where.append("m.node = {nd:String}")
    pods = pod_rows(w, " AND ".join(where), ns=namespace or "", wl=workload or "", nd=node or "")
    return {"window": w.__dict__, "pods": [{**p, "ready": bool(p["ready"])} for p in pods]}


def _usage_series(w: Window, kind: str, name: str) -> list[dict]:
    """CPU and memory over the window from raw samples, or from 5-minute rollups when the raw rows are gone."""
    raw_table, roll_table, key = (
        ("pod_sample", "pod_usage_5m", "pod") if kind == "pod" else ("node_sample", "node_usage_5m", "node")
    )
    raw_first = one(f"SELECT toUInt32(min(ts)) AS t FROM {{db}}.{raw_table} WHERE cluster = {{c:String}}", **w.params())
    if raw_first.get("t") and raw_first["t"] <= w.start + w.step:
        return rows(
            f"""
            SELECT toUInt32(toStartOfInterval(ts, INTERVAL {{step:UInt32}} SECOND)) AS t, avg(cpu_m) AS cpu_m,
                   max(cpu_m) AS cpu_max_m, avg(mem_mi) AS mem_mi, max(mem_mi) AS mem_max_mi
            FROM {{db}}.{raw_table}
            WHERE cluster = {{c:String}} AND {key} = {{n:String}}
              AND ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})
            GROUP BY t ORDER BY t""",
            **w.params(n=name),
        )
    return rows(
        f"""
        SELECT toUInt32(toStartOfInterval(m, INTERVAL greatest({{step:UInt32}}, 300) SECOND)) AS t,
               avg(cpu_avg_m) AS cpu_m, max(cpu_max_m) AS cpu_max_m, avg(mem_avg_mi) AS mem_mi,
               max(mem_max_mi) AS mem_max_mi
        FROM {{db}}.{roll_table} FINAL
        WHERE cluster = {{c:String}} AND {key} = {{n:String}}
          AND m >= toDateTime({{t0:UInt32}}) AND m < toDateTime({{t1:UInt32}})
        GROUP BY t ORDER BY t""",
        **w.params(n=name),
    )


def _events(w: Window, names: list[str]) -> list[dict]:
    return rows(
        """
        SELECT toUInt32(last_ts) AS ts, involved_kind AS kind, involved_name AS name, reason, type, message, count
        FROM {db}.k8s_event FINAL
        WHERE cluster = {c:String} AND involved_name IN {names:Array(String)}
          AND last_ts >= toDateTime({t0:UInt32}) AND last_ts < toDateTime({t1:UInt32})
        ORDER BY last_ts DESC LIMIT 200""",
        **w.params(names=names),
    )


@router.get("/pods/{name}")
def pod_detail(name: str, w: Window = Depends(window)):
    meta = one(
        """
        SELECT namespace, workload, owner_kind, owner_name, argMax(node, ts) AS node, argMax(image, ts) AS image,
               toUInt32(min(created_at)) AS created_at, toUInt32(max(ts)) AS last_seen, any(req_cpu_m) AS req_cpu_m,
               any(lim_cpu_m) AS lim_cpu_m, any(req_mem_mi) AS req_mem_mi, any(lim_mem_mi) AS lim_mem_mi,
               argMax(last_restart_reason, ts) AS last_restart_reason
        FROM {db}.pod_meta WHERE cluster = {c:String} AND pod = {n:String} AND ts <= toDateTime({t1:UInt32})
        GROUP BY namespace, workload, owner_kind, owner_name""",
        **w.params(n=name),
    )
    if not meta:
        raise HTTPException(404, f"No pod {name} in {w.cluster} before this time")
    served = rows(
        """
        SELECT toUInt32(toStartOfInterval(ts, INTERVAL {step:UInt32} SECOND)) AS t,
               sum(sample_weight) / {step:UInt32} AS rps, countIf(status = 'error') AS failed
        FROM {db}.span WHERE cluster = {c:String} AND pod = {n:String} AND kind IN ('server', 'consumer')
          AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})
        GROUP BY t ORDER BY t""",
        **w.params(n=name),
    )
    return {
        "window": w.__dict__,
        "pod": name,
        **meta,
        "usage": _usage_series(w, "pod", name),
        "served": [{**r, "rps": num(r["rps"])} for r in served],
        "events": _events(w, [name]),
    }


def node_rows(w: Window) -> list[dict]:
    snap = _snapshot_ts(w, "node_meta")
    pods = {
        r["node"]: r
        for r in rows(
            """
            SELECT node, count() AS pods, sum(req_cpu_m) AS req_cpu_m, sum(req_mem_mi) AS req_mem_mi
            FROM {db}.pod_meta FINAL WHERE cluster = {c:String} AND ts = toDateTime({snap:UInt32}) GROUP BY node""",
            **w.params(snap=snap),
        )
    }
    nodes = rows(
        """
        SELECT n.node AS node, n.pool AS pool, n.instance_type AS instance_type, n.ready AS ready,
               n.mem_pressure AS mem_pressure, n.disk_pressure AS disk_pressure, n.pid_pressure AS pid_pressure,
               n.cpu_alloc_m AS cpu_alloc_m, n.mem_alloc_mi AS mem_alloc_mi, n.pods_alloc AS pods_alloc,
               n.kubelet_version AS kubelet_version, s.cpu_m AS cpu_m, s.cpu_pct AS cpu_pct, s.mem_mi AS mem_mi,
               s.mem_pct AS mem_pct
        FROM {db}.node_meta AS n FINAL
        LEFT JOIN (
            SELECT node, argMax(cpu_m, ts) AS cpu_m, argMax(cpu_pct, ts) AS cpu_pct, argMax(mem_mi, ts) AS mem_mi,
                   argMax(mem_pct, ts) AS mem_pct
            FROM {db}.node_sample WHERE cluster = {c:String} AND ts <= toDateTime({snap:UInt32}) + 60
              AND ts > toDateTime({snap:UInt32}) - 120
            GROUP BY node
        ) AS s ON s.node = n.node
        WHERE n.cluster = {c:String} AND n.ts = toDateTime({snap:UInt32}) ORDER BY n.pool, n.node""",
        **w.params(snap=snap),
    )
    return [{**n, **{k: v for k, v in pods.get(n["node"], {"pods": 0}).items() if k != "node"}} for n in nodes]


@router.get("/nodes")
def list_nodes(w: Window = Depends(window)):
    return {"window": w.__dict__, "nodes": node_rows(w)}


@router.get("/nodes/{name}")
def node_detail(name: str, w: Window = Depends(window)):
    node = next((n for n in node_rows(w) if n["node"] == name), None)
    if node is None:
        raise HTTPException(404, f"No node {name} in {w.cluster} at this time")
    pressure = rows(
        """
        SELECT toUInt32(toStartOfInterval(ts, INTERVAL {step:UInt32} SECOND)) AS t, max(mem_pressure) AS pressure
        FROM {db}.node_meta WHERE cluster = {c:String} AND node = {n:String}
          AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})
        GROUP BY t ORDER BY t""",
        **w.params(n=name),
    )
    return {
        "window": w.__dict__,
        **node,
        "usage": _usage_series(w, "node", name),
        "pressure": pressure,
        "pods_on_node": [{**p, "ready": bool(p["ready"])} for p in pod_rows(w, "m.node = {nd:String}", nd=name)],
        "events": _events(w, [name]),
    }


@router.get("/namespaces")
def list_namespaces(w: Window = Depends(window)):
    pods = pod_rows(w)
    out: dict[str, dict] = {}
    for p in pods:
        ns = out.setdefault(
            p["namespace"],
            {
                "namespace": p["namespace"],
                "workloads": set(),
                "pods": 0,
                "ready": 0,
                "cpu_m": 0.0,
                "req_cpu_m": 0,
                "mem_mi": 0.0,
                "req_mem_mi": 0,
                "lim_mem_mi": 0,
                "restarts": 0,
            },
        )
        ns["workloads"].add(p["workload"])
        ns["pods"] += 1
        ns["ready"] += int(bool(p["ready"]))
        ns["cpu_m"] += p["cpu_m"] or 0
        ns["mem_mi"] += p["mem_mi"] or 0
        ns["req_cpu_m"] += p["req_cpu_m"]
        ns["req_mem_mi"] += p["req_mem_mi"]
        ns["lim_mem_mi"] += p["lim_mem_mi"]
        ns["restarts"] += p["restarts"] or 0
    return {
        "window": w.__dict__,
        "namespaces": [
            {**ns, "workloads": sorted(ns["workloads"]), "cpu_m": num(ns["cpu_m"], 0), "mem_mi": num(ns["mem_mi"], 0)}
            for ns in sorted(out.values(), key=lambda n: n["namespace"])
        ],
    }
