"""Releases API: deploy history, baseline comparisons, and regression assessment."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from crossfold.api.core import Window, num, one, rows, window

router = APIRouter(tags=["releases"])


@router.get("/releases")
def list_releases(
    service: str | None = Query(None, description="Filter by service"),
    status: str | None = Query(None, description="Filter by assessment: clean, regression, etc."),
    w: Window = Depends(window),
):
    where = ["cluster = {c:String}"]
    params: dict[str, Any] = {"c": w.cluster}

    if service:
        where.append("service = {s:String}")
        params["s"] = service
    if status:
        where.append("status_assessment = {st:String}")
        params["st"] = status

    sql = f"""
        SELECT
            cluster,
            service,
            release,
            image,
            toUInt32(deployed_at) AS deployed_at,
            ifNull(toUInt32(finished_at), 0) AS finished_at,
            replaced_release,
            ifNull(toUInt32(reverted_at), 0) AS reverted_at,
            status,
            git_commit,
            git_pr,
            git_branch,
            git_author,
            git_title,
            status_assessment,
            score,
            baseline_requests,
            baseline_error_rate,
            baseline_p95,
            release_requests,
            release_error_rate,
            release_p95,
            error_factor,
            p95_factor,
            summary,
            reasons,
            incident_id
        FROM {{db}}.deploy FINAL
        WHERE {" AND ".join(where)}
        ORDER BY deployed_at DESC, service ASC
    """
    deploy_rows = rows(sql, **params)

    # Calculate summary counts across the cluster
    summary_counts = one(
        """
        SELECT
            count() AS total,
            countIf(status_assessment = 'regression') AS regressions,
            countIf(status = 'reverted') AS reverted,
            countIf(status_assessment = 'clean') AS clean
        FROM {db}.deploy FINAL
        WHERE cluster = {c:String}
        """,
        c=w.cluster,
    ) or {"total": 0, "regressions": 0, "reverted": 0, "clean": 0}

    results = []
    for r in deploy_rows:
        duration_s = (r["finished_at"] - r["deployed_at"]) if r["finished_at"] > 0 else (w.at - r["deployed_at"])
        results.append(
            {
                "cluster": r["cluster"],
                "service": r["service"],
                "release": r["release"],
                "image": r["image"],
                "deployed_at": r["deployed_at"],
                "finished_at": r["finished_at"] or None,
                "duration_seconds": max(0, duration_s),
                "replaced_release": r["replaced_release"] or None,
                "reverted_at": r["reverted_at"] or None,
                "status": r["status"],
                "git": {
                    "commit": r["git_commit"],
                    "pr": r["git_pr"],
                    "branch": r["git_branch"],
                    "author": r["git_author"],
                    "title": r["git_title"],
                },
                "assessment": {
                    "status": r["status_assessment"],
                    "score": num(r["score"], 2),
                    "baseline_requests": num(r["baseline_requests"]),
                    "baseline_error_rate": num(r["baseline_error_rate"], 4),
                    "baseline_p95": num(r["baseline_p95"], 1),
                    "release_requests": num(r["release_requests"]),
                    "release_error_rate": num(r["release_error_rate"], 4),
                    "release_p95": num(r["release_p95"], 1),
                    "error_factor": num(r["error_factor"], 2),
                    "p95_factor": num(r["p95_factor"], 2),
                    "summary": r["summary"],
                    "reasons": r["reasons"],
                },
                "incident_id": r["incident_id"] or None,
            }
        )

    return {
        "window": w,
        "summary": summary_counts,
        "releases": results,
    }


@router.get("/releases/{service}/{release}")
def get_release(service: str, release: str, w: Window = Depends(window)):
    d = one(
        """
        SELECT
            cluster,
            service,
            release,
            image,
            toUInt32(deployed_at) AS deployed_at,
            ifNull(toUInt32(finished_at), 0) AS finished_at,
            replaced_release,
            ifNull(toUInt32(reverted_at), 0) AS reverted_at,
            status,
            git_commit,
            git_pr,
            git_branch,
            git_author,
            git_title,
            status_assessment,
            score,
            baseline_requests,
            baseline_error_rate,
            baseline_p95,
            release_requests,
            release_error_rate,
            release_p95,
            error_factor,
            p95_factor,
            summary,
            reasons,
            incident_id
        FROM {db}.deploy FINAL
        WHERE cluster = {c:String} AND service = {s:String} AND release = {r:String}
        """,
        c=w.cluster,
        s=service,
        r=release,
    )
    if not d:
        raise HTTPException(status_code=404, detail="Release not found")

    duration_s = (d["finished_at"] - d["deployed_at"]) if d["finished_at"] > 0 else (w.at - d["deployed_at"])

    # Route breakdown
    routes = rows(
        """
        SELECT
            route,
            method,
            sum(requests) AS req,
            sum(failed) AS err,
            sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
            quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.txn_1m FINAL
        WHERE cluster = {c:String} AND service = {s:String} AND release = {r:String}
        GROUP BY route, method
        ORDER BY req DESC
        """,
        c=w.cluster,
        s=service,
        r=release,
    )

    # Timeseries for release
    series_rows = rows(
        """
        SELECT
            toUInt32(m) AS t,
            sum(requests) AS req,
            sum(failed) AS err,
            quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.txn_1m FINAL
        WHERE cluster = {c:String} AND service = {s:String} AND release = {r:String}
        GROUP BY m
        ORDER BY m ASC
        """,
        c=w.cluster,
        s=service,
        r=release,
    )

    incident_detail = None
    if d["incident_id"]:
        inc = one(
            """
            SELECT id, severity, status, origin_kind, origin_service, root_kind, root_summary,
                   evidence_json, symptoms_json
            FROM {db}.incident FINAL
            WHERE cluster = {c:String} AND id = {id:String}
            """,
            c=w.cluster,
            id=d["incident_id"],
        )
        if inc:
            incident_detail = {
                "id": inc["id"],
                "severity": inc["severity"],
                "status": inc["status"],
                "root_summary": inc["root_summary"],
                "evidence": json.loads(inc["evidence_json"] or "[]"),
            }

    return {
        "window": w,
        "deploy": {
            "cluster": d["cluster"],
            "service": d["service"],
            "release": d["release"],
            "image": d["image"],
            "deployed_at": d["deployed_at"],
            "finished_at": d["finished_at"] or None,
            "duration_seconds": max(0, duration_s),
            "replaced_release": d["replaced_release"] or None,
            "reverted_at": d["reverted_at"] or None,
            "status": d["status"],
            "git": {
                "commit": d["git_commit"],
                "pr": d["git_pr"],
                "branch": d["git_branch"],
                "author": d["git_author"],
                "title": d["git_title"],
            },
            "assessment": {
                "status": d["status_assessment"],
                "score": num(d["score"], 2),
                "baseline_requests": num(d["baseline_requests"]),
                "baseline_error_rate": num(d["baseline_error_rate"], 4),
                "baseline_p95": num(d["baseline_p95"], 1),
                "release_requests": num(d["release_requests"]),
                "release_error_rate": num(d["release_error_rate"], 4),
                "release_p95": num(d["release_p95"], 1),
                "error_factor": num(d["error_factor"], 2),
                "p95_factor": num(d["p95_factor"], 2),
                "summary": d["summary"],
                "reasons": d["reasons"],
            },
            "incident": incident_detail,
        },
        "routes": [
            {
                "route": r["route"],
                "method": r["method"],
                "requests": num(r["req"]),
                "failed": num(r["err"]),
                "error_rate": num(r["error_rate"], 4),
                "p95": num(r["p95"], 1),
            }
            for r in routes
        ],
        "series": [
            {
                "t": s["t"],
                "requests": num(s["req"]),
                "failed": num(s["err"]),
                "p95": num(s["p95"], 1),
            }
            for s in series_rows
        ],
    }
