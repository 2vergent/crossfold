"""Services, routes and traces: application telemetry joined with what each workload runs on."""

from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query

from crossfold.api.core import QUANTILES, Window, latest_minute, num, one, rows, window

router = APIRouter()

TXN_WINDOW = "cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})"
NOW_WINDOW = "cluster = {c:String} AND m >= toDateTime({n0:UInt32}) AND m < toDateTime({n1:UInt32})"
RAW_WINDOW = "cluster = {c:String} AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})"


def now_params(w: Window) -> dict:
    """The last five complete minutes of traffic at the window end."""
    last = latest_minute(w)
    return w.params(n0=last - 240, n1=last + 60)


def traffic_series(w: Window, where: str = "1", **extra) -> list[dict]:
    found = rows(
        f"""
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {{step:UInt32}} SECOND)) AS t,
               sum(requests) / {{step:UInt32}} AS rps, sum(failed) / greatest(sum(requests), 1) AS error_rate,
               {QUANTILES}(latency) AS q
        FROM {{db}}.txn_1m FINAL
        WHERE {TXN_WINDOW} AND kind IN ('server', 'consumer') AND {where}
        GROUP BY t ORDER BY t""",
        **w.params(**extra),
    )
    return [
        {
            "t": r["t"],
            "rps": num(r["rps"]),
            "error_rate": num(r["error_rate"], 5),
            "p50": num(r["q"][0], 1),
            "p95": num(r["q"][1], 1),
            "p99": num(r["q"][2], 1),
        }
        for r in found
    ]


def service_table(w: Window) -> list[dict]:
    """Every workload with its current traffic, health and capacity."""
    p = now_params(w)
    traffic = {
        r["service"]: r
        for r in rows(
            f"""
            SELECT service, sum(requests) / 300 AS rps, sum(failed) / greatest(sum(requests), 1) AS error_rate,
                   {QUANTILES}(latency)[2] AS p95, any(kind) AS span_kind
            FROM {{db}}.txn_1m FINAL WHERE {NOW_WINDOW} AND kind IN ('server', 'consumer')
            GROUP BY service""",
            **p,
        )
    }
    spark: dict[str, list] = defaultdict(list)
    for r in rows(
        f"""
        SELECT service, toUInt32(toStartOfInterval(m, INTERVAL {{step:UInt32}} SECOND)) AS t,
               sum(requests) / {{step:UInt32}} AS rps
        FROM {{db}}.txn_1m FINAL WHERE {TXN_WINDOW} AND kind IN ('server', 'consumer')
        GROUP BY service, t ORDER BY service, t""",
        **p,
    ):
        spark[r["service"]].append(num(r["rps"]))
    capacity = rows(
        """
        SELECT workload, any(namespace) AS namespace, any(kind) AS kind, argMax(desired, m) AS desired,
               argMax(ready, m) AS ready, sum(restarts) AS restarts, sum(ooms) AS ooms
        FROM {db}.availability_1m FINAL
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY workload""",
        **p,
    )
    out = []
    for cap in capacity:
        t = traffic.get(cap["workload"], {})
        out.append(
            {
                "service": cap["workload"],
                "namespace": cap["namespace"],
                "kind": cap["kind"],
                "desired": cap["desired"],
                "ready": cap["ready"],
                "restarts": cap["restarts"],
                "ooms": cap["ooms"],
                "rps": num(t.get("rps")),
                "error_rate": num(t.get("error_rate"), 5),
                "p95": num(t.get("p95"), 1),
                "spark": spark.get(cap["workload"], []),
            }
        )
    return sorted(out, key=lambda r: -(r["rps"] or 0))


@router.get("/services")
def list_services(w: Window = Depends(window)):
    return {"window": w.__dict__, "services": service_table(w)}


@router.get("/services/{name}")
def service_detail(name: str, w: Window = Depends(window)):
    p = w.params(s=name)
    head = one(
        """
        SELECT any(namespace) AS namespace, any(kind) AS kind, argMax(desired, m) AS desired,
               argMax(ready, m) AS ready, sum(restarts) AS restarts, sum(ooms) AS ooms, sum(evictions) AS evictions
        FROM {db}.availability_1m FINAL
        WHERE cluster = {c:String} AND workload = {s:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})""",
        **p,
    )
    if not head or head.get("namespace") in (None, ""):
        raise HTTPException(404, f"No workload {name} in {w.cluster} for this window")
    routes = rows(
        f"""
        SELECT route, any(method) AS method, any(kind) AS kind, sum(requests) / {{rng:UInt32}} AS rps,
               sum(roots) > 0 AS entry, sum(failed) / greatest(sum(requests), 1) AS error_rate,
               {QUANTILES}(latency) AS q, uniqMerge(users) AS users
        FROM {{db}}.txn_1m FINAL WHERE {TXN_WINDOW} AND service = {{s:String}} AND kind IN ('server', 'consumer')
        GROUP BY route ORDER BY rps DESC""",
        rng=w.range,
        **p,
    )
    calls_out = rows(
        f"""
        SELECT peer_service, peer_host, sum(calls) / {{rng:UInt32}} AS cps,
               sum(failed) / greatest(sum(calls), 1) AS error_rate, {QUANTILES}(latency)[2] AS p95
        FROM {{db}}.edge_1m FINAL WHERE {TXN_WINDOW} AND service = {{s:String}}
        GROUP BY peer_service, peer_host ORDER BY cps DESC""",
        rng=w.range,
        **p,
    )
    calls_in = rows(
        f"""
        SELECT service AS caller, sum(calls) / {{rng:UInt32}} AS cps,
               sum(failed) / greatest(sum(calls), 1) AS error_rate, {QUANTILES}(latency)[2] AS p95
        FROM {{db}}.edge_1m FINAL WHERE {TXN_WINDOW} AND peer_service = {{s:String}}
        GROUP BY caller ORDER BY cps DESC""",
        rng=w.range,
        **p,
    )
    releases = rows(
        f"""
        SELECT release, toUInt32(min(m)) AS first_seen, toUInt32(max(m)) AS last_seen, sum(requests) AS requests,
               sum(failed) / greatest(sum(requests), 1) AS error_rate, {QUANTILES}(latency)[2] AS p95
        FROM {{db}}.txn_1m FINAL WHERE {TXN_WINDOW} AND service = {{s:String}} AND kind IN ('server', 'consumer')
        GROUP BY release ORDER BY first_seen""",
        **p,
    )
    errors = rows(
        """
        SELECT fingerprint, any(title) AS title, any(route) AS route, sum(events) AS events,
               uniqMerge(users) AS users, toUInt32(max(m)) AS last_seen
        FROM {db}.error_1m FINAL
        WHERE cluster = {c:String} AND service = {s:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY fingerprint ORDER BY sum(events) DESC LIMIT 20""",
        **p,
    )
    capacity = rows(
        """
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {step:UInt32} SECOND)) AS t, min(ready) AS ready,
               max(desired) AS desired, sum(restarts) AS restarts
        FROM {db}.availability_1m FINAL
        WHERE cluster = {c:String} AND workload = {s:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY t ORDER BY t""",
        **p,
    )
    return {
        "window": w.__dict__,
        "service": name,
        **head,
        "series": traffic_series(w, "service = {s:String}", s=name),
        "capacity": capacity,
        "routes": [
            {
                "route": r["route"],
                "method": r["method"],
                "kind": r["kind"],
                "entry": bool(r["entry"]),
                "rps": num(r["rps"]),
                "error_rate": num(r["error_rate"], 5),
                "p50": num(r["q"][0], 1),
                "p95": num(r["q"][1], 1),
                "p99": num(r["q"][2], 1),
                "users": r["users"],
            }
            for r in routes
        ],
        "calls_out": [
            {**r, "cps": num(r["cps"]), "error_rate": num(r["error_rate"], 5), "p95": num(r["p95"], 1)}
            for r in calls_out
        ],
        "calls_in": [
            {**r, "cps": num(r["cps"]), "error_rate": num(r["error_rate"], 5), "p95": num(r["p95"], 1)}
            for r in calls_in
        ],
        "releases": [{**r, "error_rate": num(r["error_rate"], 5), "p95": num(r["p95"], 1)} for r in releases],
        "errors": errors,
    }


@router.get("/routes")
def list_routes(w: Window = Depends(window), service: str | None = Query(None)):
    found = rows(
        f"""
        SELECT service, route, any(method) AS method, any(kind) AS kind, sum(roots) > 0 AS entry,
               sum(requests) / {{rng:UInt32}} AS rps, sum(failed) / greatest(sum(requests), 1) AS error_rate,
               {QUANTILES}(latency) AS q, uniqMerge(users) AS users
        FROM {{db}}.txn_1m FINAL
        WHERE {TXN_WINDOW} AND kind IN ('server', 'consumer') AND ({{s:String}} = '' OR service = {{s:String}})
        GROUP BY service, route ORDER BY rps DESC""",
        rng=w.range,
        **w.params(s=service or ""),
    )
    return {
        "window": w.__dict__,
        "routes": [
            {
                "service": r["service"],
                "route": r["route"],
                "method": r["method"],
                "kind": r["kind"],
                "entry": bool(r["entry"]),
                "rps": num(r["rps"]),
                "error_rate": num(r["error_rate"], 5),
                "p50": num(r["q"][0], 1),
                "p95": num(r["q"][1], 1),
                "p99": num(r["q"][2], 1),
                "users": r["users"],
            }
            for r in found
        ],
    }


@router.get("/routes/detail")
def route_detail(service: str, route: str, w: Window = Depends(window)):
    p = w.params(s=service, r=route)
    by_release = rows(
        f"""
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {{step:UInt32}} SECOND)) AS t, release,
               sum(requests) / {{step:UInt32}} AS rps, {QUANTILES}(latency)[2] AS p95
        FROM {{db}}.txn_1m FINAL WHERE {TXN_WINDOW} AND service = {{s:String}} AND route = {{r:String}}
        GROUP BY t, release ORDER BY t""",
        **p,
    )
    # Downstream calls per request, from raw spans over the most recent 15 minutes of the window.
    sample = w.params(s=service, r=route, t0=max(w.start, w.at - 900))
    downstream = rows(
        f"""
        WITH parents AS (
            SELECT trace_id, span_id FROM {{db}}.span
            WHERE {RAW_WINDOW} AND service = {{s:String}} AND route = {{r:String}} AND kind IN ('server', 'consumer')
            LIMIT 5000
        )
        SELECT peer_service, peer_host, route AS callee, count() / greatest((SELECT count() FROM parents), 1)
                   AS per_request, avg(duration_ms) AS avg_ms, countIf(status = 'error') / count() AS error_rate
        FROM {{db}}.span
        WHERE {RAW_WINDOW} AND service = {{s:String}} AND kind = 'client'
          AND (trace_id, parent_span_id) IN (SELECT trace_id, span_id FROM parents)
        GROUP BY peer_service, peer_host, callee ORDER BY per_request DESC""",
        **sample,
    )
    samples = rows(
        f"""
        SELECT trace_id, toUnixTimestamp64Milli(ts) AS ts_ms, duration_ms, status, http_status, release, pod
        FROM {{db}}.span
        WHERE {RAW_WINDOW} AND service = {{s:String}} AND route = {{r:String}} AND kind IN ('server', 'consumer')
        ORDER BY status = 'error' DESC, duration_ms DESC LIMIT 20""",
        **p,
    )
    errors = rows(
        """
        SELECT fingerprint, any(title) AS title, sum(events) AS events, toUInt32(max(m)) AS last_seen
        FROM {db}.error_1m FINAL
        WHERE cluster = {c:String} AND service = {s:String} AND route = {r:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY fingerprint ORDER BY sum(events) DESC LIMIT 10""",
        **p,
    )
    return {
        "window": w.__dict__,
        "service": service,
        "route": route,
        "series": traffic_series(w, "service = {s:String} AND route = {r:String}", s=service, r=route),
        "by_release": [{**r, "rps": num(r["rps"]), "p95": num(r["p95"], 1)} for r in by_release],
        "downstream": [
            {
                **r,
                "per_request": num(r["per_request"], 2),
                "avg_ms": num(r["avg_ms"], 1),
                "error_rate": num(r["error_rate"], 4),
            }
            for r in downstream
        ],
        "samples": [{**r, "duration_ms": num(r["duration_ms"], 1)} for r in samples],
        "errors": errors,
    }


@router.get("/traces/{trace_id}")
def trace(trace_id: str, w: Window = Depends(window)):
    if len(trace_id) != 32 or any(ch not in "0123456789abcdef" for ch in trace_id):
        raise HTTPException(400, "trace_id must be 32 lowercase hex characters")
    spans = rows(
        """
        SELECT span_id, parent_span_id, kind, is_trace_root, service, pod, release, route, http_method, http_status,
               status, toUnixTimestamp64Milli(ts) AS ts_ms, toFloat64(ts) * 1000 AS start_ms, duration_ms,
               peer_service, peer_host, user_id
        FROM {db}.span WHERE cluster = {c:String} AND trace_id = {id:String} ORDER BY ts""",
        **w.params(id=trace_id),
    )
    if not spans:
        raise HTTPException(404, "Trace not found; raw spans may have expired")
    errors = rows(
        """
        SELECT service, title, toUnixTimestamp64Milli(ts) AS ts_ms FROM {db}.error_event
        WHERE cluster = {c:String} AND trace_id = {id:String} ORDER BY ts""",
        **w.params(id=trace_id),
    )
    return {"trace_id": trace_id, "spans": spans, "errors": errors}
