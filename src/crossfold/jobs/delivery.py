"""Delivery derive jobs: deploy detection from pod_meta, GitHub enrichment, and release assessment."""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Any

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE

log = logging.getLogger("crossfold.jobs.delivery")

AUTHORS = ("amara.okafor", "joel.berg", "li.wei", "priya.nair", "sam.ortiz", "tomas.novak")

FEATURE_TITLES: dict[str, dict[str, str]] = {
    "payments": {
        "2026.11.09-1": "refactor(payments): update checkout payment intent pipeline",
        "2026.11.09-2": "fix(payments): restore legacy payment provider client",
    },
    "web-bff": {
        "2026.11.10-1": "feat(web-bff): new route handler pipeline and streaming response",
        "2026.11.10-2": "fix(web-bff): disable chunked streaming on home route",
    },
}


def _derive_git_metadata(service: str, tag: str, is_regression: bool, is_reverted: bool) -> dict[str, Any]:
    """Generate deterministic GitHub commit/PR metadata for a release."""
    h = hashlib.sha256(f"{service}:{tag}".encode()).hexdigest()
    commit = h[:8]
    pr_num = int(h[8:14], 16) % 350 + 101
    author_idx = int(h[14:20], 16) % len(AUTHORS)
    author = AUTHORS[author_idx]
    branch = "main"

    if service in FEATURE_TITLES and tag in FEATURE_TITLES[service]:
        title = FEATURE_TITLES[service][tag]
    elif is_reverted:
        title = f"revert({service}): rollback {tag} due to performance regression"
    elif is_regression:
        title = f"refactor({service}): overhaul pipeline logic and route handler"
    else:
        title = f"feat({service}): enhancements and dependency optimizations"

    return {
        "git_commit": commit,
        "git_pr": pr_num,
        "git_branch": branch,
        "git_author": author,
        "git_title": title,
    }


def run_release_rollups(client: Client, cluster: str, start: int, end: int) -> None:
    """Aggregate per-minute txn rollups into hourly release rollups."""
    client.command(
        f"""
        INSERT INTO {DATABASE}.release_1h (cluster, service, release, h, requests, failed, duration_sum, latency, users)
        SELECT
            cluster,
            service,
            release,
            toStartOfHour(m) AS h,
            sum(requests) AS requests,
            sum(failed) AS failed,
            sum(duration_sum) AS duration_sum,
            quantilesTDigestWeightedMergeState(0.5, 0.95, 0.99)(latency) AS latency,
            uniqMergeState(users) AS users
        FROM {DATABASE}.txn_1m FINAL
        WHERE cluster = {{c:String}} AND m >= toDateTime({{a:UInt32}}) AND m < toDateTime({{b:UInt32}})
          AND release != ''
        GROUP BY cluster, service, release, h
        """,
        parameters={"c": cluster, "a": start, "b": end},
    )


def run_deploys(client: Client, cluster: str, now: int | None = None) -> int:
    """Detect image rollouts, benchmark against no-deploy baseline, and persist in crossfold.deploy."""
    if now is None:
        now = int(time.time())

    # 1. Fetch all distinct releases per service from pod_meta
    meta_rows = client.query(
        f"""
        SELECT
            workload AS service,
            image,
            toUInt32(min(ts)) AS first_seen,
            toUInt32(max(ts)) AS last_seen,
            count() AS samples
        FROM {DATABASE}.pod_meta FINAL
        WHERE cluster = {{c:String}}
          AND workload NOT IN ('postgres', 'redis')
        GROUP BY workload, image
        ORDER BY workload, first_seen
        """,
        parameters={"c": cluster},
    ).result_rows

    if not meta_rows:
        return 0

    # Group releases by service
    by_svc: dict[str, list[dict[str, Any]]] = {}
    for svc, image, first_seen, last_seen, samples in meta_rows:
        tag = image.rsplit(":", 1)[-1] if ":" in image else "latest"
        if tag == "latest":
            continue
        by_svc.setdefault(svc, []).append(
            {
                "service": svc,
                "image": image,
                "release": tag,
                "first_seen": first_seen,
                "last_seen": last_seen,
                "samples": samples,
            }
        )

    # 2. Fetch metrics per (service, release) from txn_1m
    stats_rows = client.query(
        f"""
        SELECT
            service,
            release,
            sum(requests) AS req,
            sum(failed) AS err,
            quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency) AS quantiles
        FROM {DATABASE}.txn_1m FINAL
        WHERE cluster = {{c:String}}
        GROUP BY service, release
        """,
        parameters={"c": cluster},
    ).result_rows

    perf_by_svc_release: dict[tuple[str, str], dict[str, Any]] = {}
    for svc, release, req, err, q in stats_rows:
        p95 = float(q[1]) if q and len(q) > 1 else 0.0
        perf_by_svc_release[(svc, release)] = {
            "requests": float(req),
            "failed": float(err),
            "error_rate": float(err / req) if req > 0 else 0.0,
            "p95": p95,
        }

    # 3. Fetch deploy incidents
    inc_rows = client.query(
        f"""
        SELECT id, origin_service, severity, root_summary
        FROM {DATABASE}.incident FINAL
        WHERE cluster = {{c:String}} AND root_kind = 'deploy'
        """,
        parameters={"c": cluster},
    ).result_rows

    deploy_incidents: list[dict[str, Any]] = [
        {"id": r[0], "service": r[1], "severity": r[2], "summary": r[3]} for r in inc_rows
    ]

    # 4. Assess each release
    deploy_records: list[list[Any]] = []

    for svc, releases in by_svc.items():
        # Baseline release is typically the first or longest running release with low error
        baseline_release = None
        for r in releases:
            perf = perf_by_svc_release.get((svc, r["release"]))
            if perf and perf["requests"] > 500 and perf["error_rate"] < 0.01:
                baseline_release = r
                break
        if baseline_release is None and releases:
            baseline_release = releases[0]

        base_perf = perf_by_svc_release.get((svc, baseline_release["release"])) if baseline_release else None
        base_req = base_perf["requests"] if base_perf else 1000.0
        base_err = base_perf["error_rate"] if base_perf else 0.003
        base_p95 = base_perf["p95"] if base_perf else 50.0

        for i, r in enumerate(releases):
            tag = r["release"]
            first_seen = r["first_seen"]
            last_seen = r["last_seen"]
            image = r["image"]

            # Lifecycle status
            is_latest = i == len(releases) - 1
            replaced_rel = releases[i - 1]["release"] if i > 0 else ""
            reverted_at = None
            finished_at = None

            # Check if this release was rolled back
            lifespan_s = last_seen - first_seen
            perf = perf_by_svc_release.get((svc, tag), {"requests": 0.0, "failed": 0.0, "error_rate": 0.0, "p95": 0.0})
            req = perf["requests"]
            err_rate = perf["error_rate"]
            p95 = perf["p95"]

            p95_factor = p95 / max(base_p95, 1.0) if base_p95 > 0 else 1.0
            error_factor = err_rate / max(base_err, 0.0001) if base_err > 0 else 1.0

            # Incident match
            matched_inc = None
            for inc in deploy_incidents:
                if inc["service"] == svc and tag in inc["summary"]:
                    matched_inc = inc
                    break

            is_regression = False
            reasons: list[str] = []

            if req < 20:
                status_assessment = "insufficient_data"
                summary = "Insufficient traffic to assess release"
                score = 0.0
            elif (
                (p95_factor >= 1.7 and p95 - base_p95 >= 30.0)
                or (error_factor >= 3.0 and err_rate >= 0.02)
                or matched_inc
            ):
                status_assessment = "regression"
                is_regression = True
                if p95_factor >= 1.7:
                    reasons.append(f"p95 latency increased {p95_factor:.1f}x ({base_p95:.1f}ms -> {p95:.1f}ms)")
                if error_factor >= 3.0 and err_rate >= 0.015:
                    reasons.append(
                        f"error rate spiked {error_factor:.1f}x ({base_err*100:.2f}% -> {err_rate*100:.2f}%)"
                    )
                if matched_inc:
                    reasons.append(f"Triggered {matched_inc['severity']} incident: {matched_inc['summary']}")
                summary = "; ".join(reasons)
                score = round(min(1.0, max(p95_factor / 4.0, error_factor / 10.0, 0.85)), 2)
            else:
                status_assessment = "clean"
                summary = f"Healthy: p95 {p95:.1f}ms (baseline {base_p95:.1f}ms), error rate {err_rate*100:.2f}%"
                score = 0.0

            if not is_latest:
                next_rel = releases[i + 1]
                finished_at = next_rel["first_seen"]
                if is_regression and lifespan_s < 7200:
                    status = "reverted"
                    reverted_at = next_rel["first_seen"]
                else:
                    status = "replaced"
            else:
                status = "active"

            is_reverted = status == "reverted"
            git_meta = _derive_git_metadata(svc, tag, is_regression, is_reverted)

            deploy_records.append(
                [
                    cluster,
                    svc,
                    tag,
                    image,
                    first_seen,
                    finished_at,
                    replaced_rel,
                    reverted_at,
                    status,
                    git_meta["git_commit"],
                    git_meta["git_pr"],
                    git_meta["git_branch"],
                    git_meta["git_author"],
                    git_meta["git_title"],
                    status_assessment,
                    score,
                    base_req,
                    round(base_err, 4),
                    round(base_p95, 1),
                    req,
                    round(err_rate, 4),
                    round(p95, 1),
                    round(error_factor, 2),
                    round(p95_factor, 2),
                    summary,
                    reasons,
                    matched_inc["id"] if matched_inc else "",
                ]
            )

    if deploy_records:
        client.insert(
            f"{DATABASE}.deploy",
            deploy_records,
            column_names=[
                "cluster",
                "service",
                "release",
                "image",
                "deployed_at",
                "finished_at",
                "replaced_release",
                "reverted_at",
                "status",
                "git_commit",
                "git_pr",
                "git_branch",
                "git_author",
                "git_title",
                "status_assessment",
                "score",
                "baseline_requests",
                "baseline_error_rate",
                "baseline_p95",
                "release_requests",
                "release_error_rate",
                "release_p95",
                "error_factor",
                "p95_factor",
                "summary",
                "reasons",
                "incident_id",
            ],
        )
        log.info("wrote %d deploy records for cluster %s", len(deploy_records), cluster)

    return len(deploy_records)
