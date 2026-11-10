"""The overview: how the platform is doing now, what broke recently, and what changed."""

from fastapi import APIRouter, Depends

from crossfold.api.core import QUANTILES, Window, latest_minute, num, one, rows, window
from crossfold.api.incidents import changes_in, incidents_in
from crossfold.api.services import service_table

router = APIRouter()

DAY_S = 86400


def entry_kpis(cluster: str, t0: int, t1: int) -> dict:
    """User-facing traffic in [t0, t1): routes that start traces."""
    r = one(
        f"""
        SELECT sum(roots) / ({{t1:UInt32}} - {{t0:UInt32}}) AS rps,
               sumIf(failed, roots > 0) / greatest(sumIf(requests, roots > 0), 1) AS error_rate,
               {QUANTILES}(latency)[2] AS p95, count() > 0 AS has_data
        FROM {{db}}.txn_1m FINAL
        WHERE cluster = {{c:String}} AND m >= toDateTime({{t0:UInt32}}) AND m < toDateTime({{t1:UInt32}})
          AND roots > 0""",
        c=cluster,
        t0=t0,
        t1=t1,
    )
    if not r.get("has_data"):
        return {"rps": None, "error_rate": None, "p95": None}
    return {"rps": num(r["rps"]), "error_rate": num(r["error_rate"], 5), "p95": num(r["p95"], 1)}


@router.get("/overview")
def overview(w: Window = Depends(window)):
    last = latest_minute(w)
    n0, n1 = last - 240, last + 60
    series = rows(
        f"""
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {{step:UInt32}} SECOND)) AS t,
               sum(roots) / {{step:UInt32}} AS rps, sum(failed) / greatest(sum(requests), 1) AS error_rate,
               {QUANTILES}(latency)[2] AS p95
        FROM {{db}}.txn_1m FINAL
        WHERE cluster = {{c:String}} AND m >= toDateTime({{t0:UInt32}}) AND m < toDateTime({{t1:UInt32}})
          AND roots > 0
        GROUP BY t ORDER BY t""",
        **w.params(),
    )
    yesterday = rows(
        """
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {step:UInt32} SECOND)) + 86400 AS t,
               sum(roots) / {step:UInt32} AS rps
        FROM {db}.txn_1m FINAL
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) - 86400 AND m < toDateTime({t1:UInt32}) - 86400
          AND roots > 0
        GROUP BY t ORDER BY t""",
        **w.params(),
    )
    capacity = one(
        """
        SELECT sum(desired) AS desired_pods, sum(ready) AS ready_pods, countIf(ready = 0 AND desired > 0) AS down
        FROM {db}.availability_1m FINAL
        WHERE cluster = {c:String} AND m = (SELECT max(m) FROM {db}.availability_1m
                                           WHERE cluster = {c:String} AND m <= toDateTime({t1:UInt32}))""",
        **w.params(),
    )
    restarts = one(
        """
        SELECT sum(restarts) AS restart_count, sum(ooms) AS oom_count, sum(evictions) AS eviction_count
        FROM {db}.availability_1m FINAL
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})""",
        **w.params(),
    )
    pressured = one(
        """
        SELECT countIf(mem_pressure = 1) AS nodes, count() AS total FROM {db}.node_meta FINAL
        WHERE cluster = {c:String} AND ts = (SELECT max(ts) FROM {db}.node_meta
                                            WHERE cluster = {c:String} AND ts <= toDateTime({t1:UInt32}))""",
        **w.params(),
    )
    incidents = incidents_in(w, limit=50)
    return {
        "window": w.__dict__,
        "fresh_until": last + 60,
        "now": entry_kpis(w.cluster, n0, n1),
        "yesterday": entry_kpis(w.cluster, n0 - DAY_S, n1 - DAY_S),
        "series": [
            {**r, "rps": num(r["rps"]), "error_rate": num(r["error_rate"], 5), "p95": num(r["p95"], 1)} for r in series
        ],
        "series_yesterday": [{**r, "rps": num(r["rps"])} for r in yesterday],
        "capacity": {
            **capacity,
            **restarts,
            "nodes_under_pressure": pressured.get("nodes", 0),
            "nodes": pressured.get("total", 0),
        },
        "incidents": incidents,
        "services": service_table(w),
        "changes": changes_in(w, limit=30),
    }
