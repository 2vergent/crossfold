"""Errors API: application error clusters, frequencies, user impact and feature mapping."""

from fastapi import APIRouter, Depends

from crossfold.api.core import Window, rows, window
from crossfold.jobs.product_map import get_feature_downstream_map

router = APIRouter(tags=["errors"])


@router.get("/errors")
def list_errors(w: Window = Depends(window)):
    # Aggregated errors from error_1m in the window
    error_rows = rows(
        """
        SELECT fingerprint,
               any(title) AS title,
               any(level) AS level,
               service,
               release,
               route,
               sum(events) AS events,
               uniqMerge(users) AS users,
               toUInt32(min(m)) AS first_seen,
               toUInt32(max(m)) AS last_seen
        FROM {db}.error_1m
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY fingerprint, service, release, route
        ORDER BY sum(events) DESC
        LIMIT 100
        """,
        c=w.cluster,
        t0=w.start,
        t1=w.at,
    )

    downstream_map = get_feature_downstream_map()
    # Invert downstream map to find which features use each service
    service_to_features: dict[str, list[str]] = {}
    for feat, svcs in downstream_map.items():
        for s in svcs:
            service_to_features.setdefault(s, []).append(feat)

    items = []
    for r in error_rows:
        svc = r["service"]
        impacted_features = sorted(service_to_features.get(svc, []))
        items.append(
            {
                "fingerprint": r["fingerprint"],
                "title": r["title"],
                "level": r["level"],
                "service": svc,
                "release": r["release"],
                "route": r["route"],
                "events": int(r["events"]),
                "users": int(r["users"]),
                "first_seen": r["first_seen"],
                "last_seen": r["last_seen"],
                "impacted_features": impacted_features,
            }
        )

    return {"window": w, "errors": items}


@router.get("/errors/{fingerprint}")
def error_detail(fingerprint: str, w: Window = Depends(window)):
    error_meta = rows(
        """
        SELECT fingerprint, any(title) AS title, any(level) AS level, service, release, route,
               sum(events) AS events, uniqMerge(users) AS users,
               toUInt32(min(m)) AS first_seen, toUInt32(max(m)) AS last_seen
        FROM {db}.error_1m
        WHERE cluster = {c:String} AND fingerprint = {fp:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY fingerprint, service, release, route
        """,
        c=w.cluster,
        fp=fingerprint,
        t0=w.start,
        t1=w.at,
    )
    if not error_meta:
        return {"window": w, "error": None}

    em = error_meta[0]
    series = rows(
        """
        SELECT toUInt32(toStartOfInterval(m, INTERVAL {step:UInt32} SECOND)) AS t,
               sum(events) AS events,
               uniqMerge(users) AS users
        FROM {db}.error_1m
        WHERE cluster = {c:String} AND fingerprint = {fp:String}
          AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY t
        ORDER BY t
        """,
        c=w.cluster,
        fp=fingerprint,
        t0=w.start,
        t1=w.at,
        step=w.step,
    )

    downstream_map = get_feature_downstream_map()
    impacted_features = sorted([f for f, svcs in downstream_map.items() if em["service"] in svcs])

    return {
        "window": w,
        "error": {
            **em,
            "impacted_features": impacted_features,
            "series": [{"t": s["t"], "events": int(s["events"]), "users": int(s["users"])} for s in series],
        },
    }
