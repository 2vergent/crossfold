"""Review APIs: Downtime history, Monthly executive summary, and Workload efficiency / right-sizing."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from crossfold.api.core import Window, num, one, rows, window

router = APIRouter(tags=["review"])

# Standard cloud instance pricing approximation ($/month)
PRICE_PER_CPU_CORE_MONTH = 28.00
PRICE_PER_GB_MEM_MONTH = 3.50


@router.get("/downtime")
def get_downtime_history(w: Window = Depends(window)):
    """Historical uptime/downtime tracking, SLA compliance, and outage events."""
    # Look back over the window range (or default to 7 days if range < 24h for a solid SLA view)
    lookback_s = max(w.range, 7 * 86400)
    t0 = w.at - lookback_s
    t1 = w.at

    # 1. Total incidents in lookback
    inc_rows = rows(
        """
        SELECT
            id,
            origin_service,
            severity,
            status,
            root_kind,
            root_summary,
            toUInt32(started_at) AS started_at,
            ifNull(toUInt32(ended_at), {t1:UInt32}) AS ended_at,
            affected_services,
            affected_routes
        FROM {db}.incident FINAL
        WHERE cluster = {c:String}
          AND started_at >= toDateTime({t0:UInt32}) AND started_at <= toDateTime({t1:UInt32})
        ORDER BY started_at DESC
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    )

    total_outage_seconds = 0
    outages = []
    service_downtime: dict[str, int] = {}

    for inc in inc_rows:
        dur_s = max(60, inc["ended_at"] - inc["started_at"])
        if inc["severity"] in ("critical", "major"):
            total_outage_seconds += dur_s
            for svc in inc["affected_services"] or [inc["origin_service"]]:
                service_downtime[svc] = service_downtime.get(svc, 0) + dur_s

        outages.append(
            {
                "id": inc["id"],
                "service": inc["origin_service"],
                "severity": inc["severity"],
                "status": inc["status"],
                "root_kind": inc["root_kind"],
                "root_summary": inc["root_summary"],
                "started_at": inc["started_at"],
                "ended_at": inc["ended_at"],
                "duration_seconds": dur_s,
                "affected_services": inc["affected_services"],
                "affected_routes": inc["affected_routes"],
            }
        )

    # 2. SLA calculations
    total_period_seconds = t1 - t0
    uptime_pct = max(0.0, min(100.0, 100.0 * (1.0 - (total_outage_seconds / max(1, total_period_seconds)))))
    mttr_seconds = int(total_outage_seconds / len(outages)) if outages else 0

    # 3. Service downtime breakdown
    service_breakdown = [
        {
            "service": svc,
            "downtime_minutes": round(secs / 60, 1),
            "uptime_pct": num(max(0.0, 100.0 * (1.0 - (secs / total_period_seconds))), 3),
        }
        for svc, secs in sorted(service_downtime.items(), key=lambda kv: kv[1], reverse=True)
    ]

    return {
        "window": w,
        "period_days": round(lookback_s / 86400, 1),
        "sla": {
            "target_pct": 99.9,
            "actual_pct": num(uptime_pct, 3),
            "total_outage_minutes": round(total_outage_seconds / 60, 1),
            "incident_count": len(outages),
            "mttr_minutes": round(mttr_seconds / 60, 1),
        },
        "services": service_breakdown,
        "outages": outages,
    }


@router.get("/monthly")
def get_monthly_summary(w: Window = Depends(window)):
    """Executive monthly report: traffic, reliability, deploy cadence, and root causes."""
    t0 = w.at - 30 * 86400
    t1 = w.at

    # 1. Traffic & Latency totals
    traffic = one(
        """
        SELECT
            sum(requests) AS total_requests,
            sum(failed) AS total_failed,
            sum(failed) / greatest(1.0, sum(requests)) AS error_rate,
            quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.txn_1m FINAL
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    ) or {}

    # 2. Deploys summary
    deploy_summary = one(
        """
        SELECT
            count() AS total_deploys,
            countIf(status_assessment = 'clean') AS clean_deploys,
            countIf(status_assessment = 'regression') AS regressions,
            countIf(status = 'reverted') AS rollbacks
        FROM {db}.deploy FINAL
        WHERE cluster = {c:String} AND deployed_at >= toDateTime({t0:UInt32}) AND deployed_at <= toDateTime({t1:UInt32})
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    ) or {}

    # 3. Incidents by root kind
    root_causes = rows(
        """
        SELECT
            root_kind,
            count() AS count,
            avg(ifNull(toUInt32(ended_at), {t1:UInt32}) - toUInt32(started_at)) AS avg_duration_s
        FROM {db}.incident FINAL
        WHERE cluster = {c:String} AND started_at >= toDateTime({t0:UInt32}) AND started_at <= toDateTime({t1:UInt32})
        GROUP BY root_kind
        ORDER BY count DESC
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    )

    # 4. Top slowest routes
    slowest_routes = rows(
        """
        SELECT
            service,
            route,
            sum(requests) AS req,
            quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(latency)[2] AS p95
        FROM {db}.txn_1m FINAL
        WHERE cluster = {c:String} AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})
        GROUP BY service, route
        HAVING req > 500
        ORDER BY p95 DESC
        LIMIT 5
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    )

    return {
        "window": w,
        "traffic": {
            "total_requests": num(traffic.get("total_requests", 0)),
            "total_failed": num(traffic.get("total_failed", 0)),
            "error_rate": num(traffic.get("error_rate", 0), 4),
            "p95": num(traffic.get("p95", 0), 1),
            "avg_rps": num(float(traffic.get("total_requests", 0)) / (30 * 86400), 2),
        },
        "delivery": {
            "total_deploys": deploy_summary.get("total_deploys", 0),
            "clean_deploys": deploy_summary.get("clean_deploys", 0),
            "regressions": deploy_summary.get("regressions", 0),
            "rollbacks": deploy_summary.get("rollbacks", 0),
            "success_rate": num(
                100.0
                * (
                    1.0
                    - (
                        float(deploy_summary.get("regressions", 0))
                        / max(1, float(deploy_summary.get("total_deploys", 1)))
                    )
                ),
                1,
            ),
        },
        "root_causes": [
            {
                "kind": r["root_kind"],
                "count": r["count"],
                "avg_duration_minutes": round(r["avg_duration_s"] / 60, 1),
            }
            for r in root_causes
        ],
        "slowest_routes": [
            {
                "service": r["service"],
                "route": r["route"],
                "requests": num(r["req"]),
                "p95": num(r["p95"], 1),
            }
            for r in slowest_routes
        ],
    }


@router.get("/efficiency")
def get_efficiency(w: Window = Depends(window)):
    """Workload right-sizing analysis: requested vs used CPU and memory, with cost savings."""
    # Look back over recent pod usage (trailing 24h or window range)
    t0 = w.at - max(86400, w.range)
    t1 = w.at

    workload_rows = rows(
        """
        SELECT
            namespace,
            workload,
            count(DISTINCT pod) AS pods,
            avg(req_cpu_m) AS req_cpu_m,
            quantile(0.95)(cpu_max_m) AS p95_cpu_m,
            max(cpu_max_m) AS peak_cpu_m,
            avg(req_mem_mi) AS req_mem_mi,
            quantile(0.95)(mem_max_mi) AS p95_mem_mi,
            max(mem_max_mi) AS peak_mem_mi
        FROM {db}.pod_usage_5m FINAL
        WHERE cluster = {c:String}
          AND m >= toDateTime({t0:UInt32}) AND m <= toDateTime({t1:UInt32})
          AND req_cpu_m > 0
        GROUP BY namespace, workload
        ORDER BY workload
        """,
        c=w.cluster,
        t0=t0,
        t1=t1,
    )

    total_req_cpu_cores = 0.0
    total_used_cpu_cores = 0.0
    total_req_mem_gb = 0.0
    total_used_mem_gb = 0.0
    total_monthly_savings = 0.0

    workloads = []
    for r in workload_rows:
        pods = max(1, r["pods"])
        req_cpu_m = r["req_cpu_m"]
        p95_cpu_m = r["p95_cpu_m"]
        req_mem_mi = r["req_mem_mi"]
        p95_mem_mi = r["p95_mem_mi"]

        # Recommendations: provide 30% headroom above p95
        rec_cpu_m = max(50, round((p95_cpu_m * 1.30) / 25) * 25)
        rec_mem_mi = max(128, round((p95_mem_mi * 1.30) / 64) * 64)

        cpu_saving_cores = max(0.0, (req_cpu_m - rec_cpu_m) * pods / 1000.0)
        mem_saving_gb = max(0.0, (req_mem_mi - rec_mem_mi) * pods / 1024.0)

        monthly_saving = (cpu_saving_cores * PRICE_PER_CPU_CORE_MONTH) + (mem_saving_gb * PRICE_PER_GB_MEM_MONTH)

        total_req_cpu_cores += (req_cpu_m * pods) / 1000.0
        total_used_cpu_cores += (p95_cpu_m * pods) / 1000.0
        total_req_mem_gb += (req_mem_mi * pods) / 1024.0
        total_used_mem_gb += (p95_mem_mi * pods) / 1024.0
        total_monthly_savings += monthly_saving

        workloads.append(
            {
                "namespace": r["namespace"],
                "workload": r["workload"],
                "pods": pods,
                "current": {
                    "req_cpu_m": round(req_cpu_m),
                    "req_mem_mi": round(req_mem_mi),
                },
                "observed": {
                    "p95_cpu_m": round(p95_cpu_m),
                    "peak_cpu_m": round(r["peak_cpu_m"]),
                    "p95_mem_mi": round(p95_mem_mi),
                    "peak_mem_mi": round(r["peak_mem_mi"]),
                },
                "recommended": {
                    "req_cpu_m": rec_cpu_m,
                    "req_mem_mi": rec_mem_mi,
                },
                "monthly_savings_usd": round(monthly_saving, 2),
            }
        )

    # Sort workloads by potential savings
    workloads.sort(key=lambda w: w["monthly_savings_usd"], reverse=True)

    return {
        "window": w,
        "totals": {
            "requested_cpu_cores": round(total_req_cpu_cores, 1),
            "p95_used_cpu_cores": round(total_used_cpu_cores, 1),
            "cpu_utilization_pct": num(100.0 * total_used_cpu_cores / max(0.1, total_req_cpu_cores), 1),
            "requested_mem_gb": round(total_req_mem_gb, 1),
            "p95_used_mem_gb": round(total_used_mem_gb, 1),
            "mem_utilization_pct": num(100.0 * total_used_mem_gb / max(0.1, total_req_mem_gb), 1),
            "estimated_monthly_savings_usd": round(total_monthly_savings, 2),
        },
        "workloads": workloads,
    }
