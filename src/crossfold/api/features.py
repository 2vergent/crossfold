"""Features API: product map status, metrics per feature, and trace attribution."""

from fastapi import APIRouter, Depends, HTTPException

from crossfold.api.core import Window, num, rows, window
from crossfold.jobs.product_map import get_feature_downstream_map

router = APIRouter(tags=["features"])


@router.get("/features")
def list_features(w: Window = Depends(window)):
    # 1. Feature metadata
    feature_meta = rows("""
        SELECT name, display_name, description, team
        FROM {db}.feature FINAL
        ORDER BY name
    """)
    if not feature_meta:
        return {"window": w, "features": []}

    # 2. Sub-features
    sub_meta = rows("""
        SELECT feature, name, display_name, description
        FROM {db}.sub_feature FINAL
        ORDER BY feature, name
    """)
    sub_by_feature: dict[str, list[dict]] = {}
    for sm in sub_meta:
        sub_by_feature.setdefault(sm["feature"], []).append(sm)

    # 3. Metrics now (window [t0, t1))
    now_metrics = {
        r["feature"]: r
        for r in rows(
            """
            SELECT feature,
                   sum(requests) / {range:UInt32} AS rps,
                   sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
                   quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
            FROM {db}.feature_1m
            WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
            GROUP BY feature
            """,
            c=w.cluster,
            t0=w.start,
            t1=w.at,
            range=w.range,
        )
    }

    # 4. Metrics yesterday (window [t0 - 86400, t1 - 86400))
    yesterday_metrics = {
        r["feature"]: r
        for r in rows(
            """
            SELECT feature,
                   sum(requests) / {range:UInt32} AS rps,
                   sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
                   quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
            FROM {db}.feature_1m
            WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
            GROUP BY feature
            """,
            c=w.cluster,
            t0=w.start - 86400,
            t1=w.at - 86400,
            range=w.range,
        )
    }

    # 5. Active incidents in the window
    active_incidents = rows(
        """
        SELECT id, severity, origin_service AS origin, origin_kind, affected_services, root_kind, root_summary
        FROM {db}.incident FINAL
        WHERE cluster = {c:String} AND started_at <= toDateTime({t1:UInt32}) AND ended_at >= toDateTime({t0:UInt32})
        """,
        c=w.cluster,
        t0=w.start,
        t1=w.at,
    )

    downstream_map = get_feature_downstream_map()

    features_out = []
    for fm in feature_meta:
        fname = fm["name"]
        m_now = now_metrics.get(fname, {})
        m_yest = yesterday_metrics.get(fname, {})
        deps = sorted(downstream_map.get(fname, []))

        # Check incidents impacting this feature
        impacting_incidents = []
        for inc in active_incidents:
            origin = inc.get("origin")
            affected = set(inc.get("affected_services", []))
            if origin:
                affected.add(origin)
            if any(svc in deps for svc in affected):
                impacting_incidents.append(inc)

        now_err = m_now.get("error_rate", 0.0) or 0.0
        now_p95 = m_now.get("p95", 0.0) or 0.0
        yest_p95 = m_yest.get("p95", 0.0) or 0.0

        # Health status calculation
        status = "healthy"
        if impacting_incidents or now_err >= 0.05 or (yest_p95 > 0 and now_p95 >= 3.0 * yest_p95):
            status = (
                "down"
                if (now_err >= 0.05 or any(i.get("severity") == "critical" for i in impacting_incidents))
                else "degraded"
            )
        elif now_err >= 0.015 or (yest_p95 > 0 and now_p95 >= 1.6 * yest_p95):
            status = "degraded"

        features_out.append(
            {
                "name": fname,
                "display_name": fm["display_name"],
                "description": fm["description"],
                "team": fm["team"],
                "status": status,
                "sub_features": sub_by_feature.get(fname, []),
                "downstream_services": deps,
                "incidents": impacting_incidents,
                "now": {
                    "rps": num(m_now.get("rps", 0.0)),
                    "error_rate": num(now_err, 4),
                    "p95": num(now_p95, 1),
                },
                "yesterday": {
                    "rps": num(m_yest.get("rps", 0.0)),
                    "error_rate": num(m_yest.get("error_rate", 0.0), 4),
                    "p95": num(yest_p95, 1),
                },
            }
        )

    return {"window": w, "features": features_out}


@router.get("/features/{name}")
def feature_detail(name: str, w: Window = Depends(window)):
    feature_meta = rows(
        "SELECT name, display_name, description, team FROM {db}.feature FINAL WHERE name = {n:String}", n=name
    )
    if not feature_meta:
        raise HTTPException(404, f"Feature '{name}' not found")
    fm = feature_meta[0]

    # Sub-features
    subs = rows(
        """
        SELECT sub_feature,
               sum(requests) / {range:UInt32} AS rps,
               sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
               quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.feature_1m
        WHERE cluster = {c:String} AND feature = {f:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY sub_feature
        ORDER BY rps DESC
        """,
        c=w.cluster,
        f=name,
        t0=w.start,
        t1=w.at,
        range=w.range,
    )

    # Time series
    series = rows(
        """
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {step:UInt32} SECOND)) AS t,
               sum(requests) / {step:UInt32} AS rps,
               sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
               quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.feature_1m
        WHERE cluster = {c:String} AND feature = {f:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY t
        ORDER BY t
        """,
        c=w.cluster,
        f=name,
        t0=w.start,
        t1=w.at,
        step=w.step,
    )

    # Routes mapped
    routes = rows(
        """
        SELECT service, method, route, sub_feature
        FROM {db}.feature_route FINAL
        WHERE cluster = {c:String} AND feature = {f:String}
        ORDER BY service, route
        """,
        c=w.cluster,
        f=name,
    )

    downstream_map = get_feature_downstream_map()
    deps = sorted(downstream_map.get(name, []))

    return {
        "window": w,
        "feature": {
            **fm,
            "downstream_services": deps,
            "sub_features": [
                {
                    "name": s["sub_feature"],
                    "rps": num(s["rps"]),
                    "error_rate": num(s["error_rate"], 4),
                    "p95": num(s["p95"], 1),
                }
                for s in subs
            ],
            "routes": routes,
            "series": [
                {
                    "t": s["t"],
                    "rps": num(s["rps"]),
                    "error_rate": num(s["error_rate"], 4),
                    "p95": num(s["p95"], 1),
                }
                for s in series
            ],
        },
    }
