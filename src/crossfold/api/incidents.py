"""Incidents with their evidence, and the timeline of changes and warnings around them."""

import json

from fastapi import APIRouter, Depends, HTTPException

from crossfold.api.core import Window, rows, window
from crossfold.api.services import traffic_series
from crossfold.jobs.product_map import get_feature_downstream_map

router = APIRouter()

OPEN_GRACE_S = 300  # an incident whose last symptom is this recent counts as ongoing


def _incident(r: dict, at: int) -> dict:
    """Shape an incident row as of `at`: anything still showing symptoms near `at` is open."""
    ongoing = r["ended_at"] >= at - OPEN_GRACE_S
    downstream_map = get_feature_downstream_map()
    affected_svcs = set(r.get("affected_services", []))
    if r.get("origin_service"):
        affected_svcs.add(r["origin_service"])
    affected_features = sorted([feat for feat, svcs in downstream_map.items() if any(s in svcs for s in affected_svcs)])

    return {
        "id": r["id"],
        "started_at": r["started_at"],
        "ended_at": None if ongoing else r["ended_at"],
        "last_symptom_at": min(r["ended_at"], at),
        "status": "open" if ongoing else "resolved",
        "severity": r["severity"],
        "signal": r["signal"],
        "origin_kind": r["origin_kind"],
        "origin": r["origin_service"],
        "affected_services": r["affected_services"],
        "affected_features": affected_features,
        "affected_routes": r["affected_routes"],
        "root_kind": r["root_kind"],
        "root_summary": r["root_summary"],
    }


INCIDENT_COLUMNS = """
    id, toUInt32(started_at) AS started_at, toUInt32(ended_at) AS ended_at, severity, signal, origin_kind,
    origin_service, affected_services, affected_routes, root_kind, root_summary"""


def incidents_in(w: Window, limit: int = 200) -> list[dict]:
    found = rows(
        f"""
        SELECT {INCIDENT_COLUMNS} FROM {{db}}.incident FINAL
        WHERE cluster = {{c:String}} AND started_at <= toDateTime({{t1:UInt32}})
          AND ended_at >= toDateTime({{t0:UInt32}})
        ORDER BY started_at DESC LIMIT {{lim:UInt32}}""",
        **w.params(lim=limit),
    )
    return [_incident(r, w.at) for r in found]


@router.get("/incidents")
def list_incidents(w: Window = Depends(window)):
    return {"window": w.__dict__, "incidents": incidents_in(w)}


@router.get("/incidents/{incident_id}")
def incident_detail(incident_id: str, w: Window = Depends(window)):
    found = rows(
        f"SELECT {INCIDENT_COLUMNS}, evidence_json, symptoms_json FROM {{db}}.incident FINAL "
        "WHERE cluster = {c:String} AND id = {id:String}",
        **w.params(id=incident_id),
    )
    if not found:
        raise HTTPException(404, f"No incident {incident_id}")
    r = found[0]
    if r["started_at"] > w.at:
        raise HTTPException(404, "This incident had not started at the requested time")
    start, end = r["started_at"], min(r["ended_at"], w.at)
    context = Window(w.cluster, min(w.at, end + 1800) // 60 * 60, start - 3600, 60, w.travelling)
    origin_series = (
        traffic_series(context, "service = {s:String}", s=r["origin_service"]) if r["origin_kind"] == "service" else []
    )
    return {
        **_incident(r, w.at),
        "evidence": json.loads(r["evidence_json"]),
        "symptoms": json.loads(r["symptoms_json"]),
        "context": {"start": context.start, "end": context.at, "origin_series": origin_series},
        "changes": changes_in(Window(w.cluster, end, start - 3600, 60, w.travelling)),
    }


def changes_in(w: Window, limit: int = 100) -> list[dict]:
    """Rollouts, recorded changes and notable Kubernetes warnings in the window, newest first."""
    deploys = rows(
        """
        SELECT 'deploy' AS kind, workload AS target, image, toUInt32(min(ts)) AS first_seen
        FROM {db}.pod_meta
        WHERE cluster = {c:String} AND ts >= toDateTime({t0:UInt32}) - 120 AND ts < toDateTime({t1:UInt32})
        GROUP BY workload, image HAVING first_seen >= {t0:UInt32}""",
        **w.params(),
    )
    recorded = rows(
        """
        SELECT kind, target, summary, author, ref, toUInt32(ts) AS at FROM {db}.change_event FINAL
        WHERE cluster = {c:String} AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})""",
        **w.params(),
    )
    warnings = rows(
        """
        SELECT reason, involved_kind, any(involved_name) AS example, count() AS n, toUInt32(min(last_ts)) AS first_at,
               any(message) AS message
        FROM {db}.k8s_event FINAL
        WHERE cluster = {c:String} AND type = 'Warning'
          AND last_ts >= toDateTime({t0:UInt32}) AND last_ts < toDateTime({t1:UInt32})
        GROUP BY reason, involved_kind, toStartOfInterval(last_ts, INTERVAL 10 MINUTE)""",
        **w.params(),
    )
    out = [
        {
            "ts": d["first_seen"],
            "kind": "deploy",
            "target": d["target"],
            "summary": f"Rolled out {d['image'].rsplit(':', 1)[-1]}",
            "detail": d["image"],
        }
        for d in deploys
    ]
    out += [
        {"ts": c["at"], "kind": c["kind"], "target": c["target"], "summary": c["summary"], "detail": c["author"]}
        for c in recorded
    ]
    out += [
        {
            "ts": e["first_at"],
            "kind": "warning",
            "target": e["example"],
            "summary": f"{e['reason']} on {e['n']} {e['involved_kind'].lower()}{'s' if e['n'] > 1 else ''}",
            "detail": e["message"],
        }
        for e in warnings
    ]
    return sorted(out, key=lambda c: -c["ts"])[:limit]


@router.get("/changes")
def list_changes(w: Window = Depends(window)):
    return {"window": w.__dict__, "changes": changes_in(w, limit=500)}
