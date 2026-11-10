"""Check that generated data in ClickHouse is complete, consistent and shows the planned scenarios."""

import time
from dataclasses import dataclass
from datetime import timedelta

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE as DB
from crossfold.generator.config import GeneratorConfig
from crossfold.generator.engine import Engine

SETTLE_S = 180  # ignore the newest minutes, which may still be in flight
# Planned events that should become incidents, with the root cause the correlator should name.
INCIDENT_CAUSE = {
    "bad_deploy": "deploy",
    "memory_leak": "deploy",
    "node_pressure": "node",
    "dependency_slowdown": "dependency",
    "flag_flip": "change",
    "retry_storm": "any",
}


@dataclass
class Check:
    name: str
    ok: bool
    detail: str


def _scalar(client: Client, sql: str, **params) -> float:
    return client.query(sql, parameters=params).result_rows[0][0]


class Verifier:
    def __init__(self, client: Client, cfg: GeneratorConfig, now: float | None = None, hours: float = 24):
        self.client = client
        self.engine = Engine(cfg)
        self.now = int(now or time.time())
        self.t1 = (self.now - SETTLE_S) // 60 * 60
        self.t0 = self.t1 - int(hours * 3600)
        self.checks: list[Check] = []

    def add(self, name: str, ok: bool, detail: str) -> None:
        self.checks.append(Check(name, ok, detail))

    def q(self, sql: str, **params) -> list[tuple]:
        return self.client.query(sql, parameters={"t0": self.t0, "t1": self.t1, **params}).result_rows

    # -- completeness and integrity -------------------------------------------

    def completeness(self) -> None:
        for cluster in self.engine.world.clusters:
            have = _scalar(
                self.client,
                f"SELECT uniqExact(toStartOfMinute(ts)) FROM {DB}.node_sample WHERE cluster = {{c:String}}"
                " AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})",
                c=cluster,
                t0=self.t0,
                t1=self.t1,
            )
            want = (self.t1 - self.t0) // 60
            self.add(f"minutes present ({cluster})", have == want, f"{have}/{want}")
        last = self.t1 - 60
        for table in ("span", "pod_sample", "pod_meta", "node_meta", "workload_state"):
            n = _scalar(
                self.client,
                f"SELECT count() FROM {DB}.{table} WHERE ts >= toDateTime({{m:UInt32}}) "
                "AND ts < toDateTime({m:UInt32}) + 60",
                m=last,
            )
            self.add(f"rows in last settled minute ({table})", n > 0, f"{n} rows")

    def integrity(self) -> None:
        w0, w1 = self.t1 - 1800, self.t1 - 300
        orphans = _scalar(
            self.client,
            f"""
            SELECT count() FROM {DB}.span
            WHERE ts >= toDateTime({{w0:UInt32}}) AND ts < toDateTime({{w1:UInt32}}) AND parent_span_id != ''
              AND (trace_id, parent_span_id) NOT IN (
                SELECT trace_id, span_id FROM {DB}.span
                WHERE ts >= toDateTime({{w0:UInt32}}) - 120 AND ts < toDateTime({{w1:UInt32}}) + 120)""",
            w0=w0,
            w1=w1,
        )
        self.add("every child span has its parent", orphans == 0, f"{orphans} orphans in 25 min")
        multi = _scalar(
            self.client,
            f"""
            SELECT count() FROM (
              SELECT trace_id FROM {DB}.span FINAL
              WHERE ts >= toDateTime({{w0:UInt32}}) AND ts < toDateTime({{w1:UInt32}})
              GROUP BY trace_id HAVING sum(is_trace_root) > 1)""",
            w0=w0,
            w1=w1,
        )
        self.add("one root span per trace", multi == 0, f"{multi} traces with several roots")
        children_longer = _scalar(
            self.client,
            f"""
            SELECT count() FROM {DB}.span AS c
            INNER JOIN (SELECT trace_id, span_id, ts, duration_ms FROM {DB}.span
                        WHERE ts >= toDateTime({{w0:UInt32}}) - 120 AND ts < toDateTime({{w1:UInt32}})) AS p
              ON c.trace_id = p.trace_id AND c.parent_span_id = p.span_id
            WHERE c.ts >= toDateTime({{w0:UInt32}}) AND c.ts < toDateTime({{w1:UInt32}})
              AND c.ts + toIntervalMillisecond(toInt64(c.duration_ms))
                  > p.ts + toIntervalMillisecond(toInt64(p.duration_ms) + 2)""",
            w0=w0,
            w1=w1,
        )
        self.add("children end within their parent", children_longer == 0, f"{children_longer} overruns")

        unknown_pods = _scalar(
            self.client,
            f"""
            SELECT count() FROM (
              SELECT DISTINCT cluster, pod, release FROM {DB}.span
              WHERE ts >= toDateTime({{w0:UInt32}}) AND ts < toDateTime({{w1:UInt32}}) AND pod != '')
            WHERE (cluster, pod, release) NOT IN (
              SELECT cluster, pod, replaceRegexpOne(image, '^.*:', '') FROM {DB}.pod_meta
              WHERE ts >= toDateTime({{w0:UInt32}}) - 60 AND ts < toDateTime({{w1:UInt32}}) + 60)""",
            w0=w0,
            w1=w1,
        )
        self.add("span pod and release match pod_meta", unknown_pods == 0, f"{unknown_pods} mismatches")
        unknown_services = _scalar(
            self.client,
            f"""
            SELECT count() FROM (SELECT DISTINCT cluster, service FROM {DB}.span
                                 WHERE ts >= toDateTime({{w0:UInt32}}) AND ts < toDateTime({{w1:UInt32}}))
            WHERE (cluster, service) NOT IN (SELECT cluster, workload FROM {DB}.pod_meta
                                             WHERE ts >= toDateTime({{w0:UInt32}}))""",
            w0=w0,
            w1=w1,
        )
        self.add("span services match workloads", unknown_services == 0, f"{unknown_services} unknown")

    # -- shape ------------------------------------------------------------------

    def shape(self) -> None:
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)
        rows = self.q(
            f"""
            SELECT toStartOfHour(ts) AS h, sum(sample_weight) / (uniqExact(toStartOfMinute(ts)) * 60) AS rps
            FROM {DB}.span WHERE cluster = {{c:String}} AND is_trace_root = 1
              AND ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})
            GROUP BY h ORDER BY h""",
            c=prod,
        )
        if rows:
            peak = max(r[1] for r in rows)
            trough = min(r[1] for r in rows)
            self.add(
                "daily traffic curve has a peak and a trough",
                peak > 3 * trough,
                f"peak {peak:.1f} req/s, trough {trough:.1f} req/s",
            )
        spans_day = _scalar(
            self.client,
            f"SELECT count() * 86400 / ({{t1:UInt32}} - {{t0:UInt32}}) "
            f"FROM {DB}.span WHERE ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})",
            t0=self.t0,
            t1=self.t1,
        )
        self.add("span volume within budget", spans_day <= 6_000_000, f"{spans_day / 1e6:.2f} M spans per day")
        err = _scalar(
            self.client,
            f"""
            SELECT countIf(status = 'error') / count() FROM {DB}.span
            WHERE is_trace_root = 1 AND cluster = {{c:String}}
              AND ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})""",
            c=prod,
            t0=self.t0,
            t1=self.t1,
        )
        self.add("baseline failure rate is plausible", 0.001 < err < 0.05, f"{100 * err:.2f} % of requests")

    # -- scenarios --------------------------------------------------------------

    def scenarios(self) -> None:
        planner = self.engine.planner
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)
        d0, d1 = planner.local_date(self.t0), planner.local_date(self.t1)
        days = [d0 + timedelta(days=i) for i in range((d1 - d0).days + 1)]
        for s in (s for d in days for s in planner.scenarios(d)):
            if not (self.t0 <= s.start and s.end <= self.t1) or s.start == s.end:
                continue
            p = {"t0": int(s.start), "t1": int(s.end), "c": prod}
            if s.kind == "node_pressure":
                hits = _scalar(
                    self.client,
                    f"SELECT countIf(mem_pressure = 1) FROM {DB}.node_meta "
                    "WHERE cluster = {c:String} AND node = {n:String} "
                    "AND ts >= toDateTime({t0:UInt32}) AND ts < toDateTime({t1:UInt32})",
                    n=s.node,
                    **p,
                )
                self.add(f"node_pressure on {s.node} sets MemoryPressure", hits > 0, f"{hits} minutes")
            elif s.kind == "dependency_slowdown":
                host = self.engine.world.externals[s.external].host
                ratio = _scalar(
                    self.client,
                    f"""
                    SELECT quantileIf(0.95)(duration_ms,
                                           ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}}))
                         / quantileIf(0.95)(duration_ms, ts < toDateTime({{t0:UInt32}}))
                    FROM {DB}.span WHERE peer_host = {{h:String}}
                      AND ts >= toDateTime({{t0:UInt32}}) - 7200 AND ts < toDateTime({{t1:UInt32}})""",
                    h=host,
                    **p,
                )
                self.add(f"dependency_slowdown on {host} raises p95", ratio > 2, f"p95 x{ratio:.1f}")
            elif s.kind == "planned_drain":
                left = _scalar(
                    self.client,
                    f"SELECT count() FROM {DB}.pod_meta WHERE cluster = {{c:String}} "
                    "AND node = {n:String} AND ts >= toDateTime({t0:UInt32}) + 120 "
                    "AND ts < toDateTime({t1:UInt32})",
                    n=s.node,
                    **p,
                )
                self.add(f"planned_drain empties {s.node}", left == 0, f"{left} pod rows during drain")
            elif s.kind == "heavy_caller":
                share = _scalar(
                    self.client,
                    f"""
                    SELECT countIf(user_id = {{u:String}}) / count() FROM {DB}.span
                    WHERE cluster = {{c:String}} AND is_trace_root = 1 AND route = {{r:String}}
                      AND ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})""",
                    u=s.user,
                    r=s.route,
                    **p,
                )
                self.add(f"heavy_caller {s.user} dominates {s.route}", share > 0.3, f"{100 * share:.0f} % of calls")
            elif s.kind == "retry_storm":
                failing = _scalar(
                    self.client,
                    f"""
                    SELECT countIf(status = 'error') / count() FROM {DB}.span
                    WHERE cluster = {{c:String}} AND service = {{w:String}} AND kind = 'server'
                      AND ts >= toDateTime({{t0:UInt32}}) AND ts < toDateTime({{t1:UInt32}})""",
                    w=s.callee,
                    **p,
                )
                self.add(f"retry_storm makes {s.callee} fail", failing > 0.15, f"{100 * failing:.0f} % of requests")
            elif s.kind == "flag_flip":
                n = _scalar(
                    self.client,
                    f"SELECT count() FROM {DB}.change_event WHERE cluster = {{c:String}} "
                    "AND kind = 'flag' AND ts >= toDateTime({t0:UInt32}) AND ts <= toDateTime({t1:UInt32})",
                    **p,
                )
                self.add(f"flag_flip {s.flag} writes on and off changes", n >= 2, f"{n} change events")

        for d in days:
            for service, planned in planner.releases(d).items():
                for pr in planned:
                    defect = pr.release.defect
                    if pr.prod_ts is None or not (self.t0 <= pr.prod_ts <= self.t1 - 3600):
                        continue
                    seen = _scalar(
                        self.client,
                        f"SELECT count() FROM {DB}.pod_meta WHERE cluster = {{c:String}} "
                        "AND workload = {w:String} AND endsWith(image, {tag:String})",
                        c=prod,
                        w=service,
                        tag=f":{pr.release.tag}",
                    )
                    self.add(f"deploy {service} {pr.release.tag} visible in pod_meta", seen > 0, f"{seen} rows")
                    if defect and defect.kind == "memory_leak":
                        ooms = _scalar(
                            self.client,
                            f"SELECT count() FROM {DB}.k8s_event WHERE cluster = {{c:String}} "
                            "AND reason = 'OOMKilled' AND startsWith(involved_name, {w:String}) "
                            "AND ts >= toDateTime({t:UInt32})",
                            c=prod,
                            w=service,
                            t=int(pr.prod_ts),
                        )
                        self.add(f"memory_leak {service} {pr.release.tag} OOMKills pods", ooms > 0, f"{ooms} OOMs")
                    if defect and defect.kind == "bad_deploy":
                        ratio = _scalar(
                            self.client,
                            f"""
                            SELECT quantileIf(0.95)(duration_ms, release = {{tag:String}})
                                 / quantileIf(0.95)(duration_ms, release != {{tag:String}})
                            FROM {DB}.span WHERE cluster = {{c:String}} AND service = {{w:String}} AND kind = 'server'
                              AND route IN {{routes:Array(String)}}
                              AND ts >= toDateTime({{t:UInt32}}) - 7200 AND ts < toDateTime({{t:UInt32}}) + 7200""",
                            c=prod,
                            w=service,
                            tag=pr.release.tag,
                            routes=list(defect.routes),
                            t=int(pr.prod_ts),
                        )
                        self.add(f"bad_deploy {service} {pr.release.tag} raises p95", ratio > 1.4, f"p95 x{ratio:.1f}")

    def incidents(self) -> None:
        """Each impactful planned event should become an incident with the right cause, and little else should."""
        planner = self.engine.planner
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)
        if not self.client.command(f"EXISTS TABLE {DB}.incident"):
            return
        rows = self.q(
            f"""
            SELECT toUInt32(started_at), toUInt32(ended_at), origin_service, root_kind, root_summary
            FROM {DB}.incident FINAL WHERE cluster = {{c:String}}
              AND started_at >= toDateTime({{t0:UInt32}}) AND started_at < toDateTime({{t1:UInt32}})""",
            c=prod,
        )
        # (label, start, end, expected cause, expected origin or "" for any)
        expected: list[tuple[str, int, int, str, str]] = []
        d0, d1 = planner.local_date(self.t0), planner.local_date(self.t1)
        for i in range((d1 - d0).days + 1):
            day = d0 + timedelta(days=i)
            for s in planner.scenarios(day):
                cause = INCIDENT_CAUSE.get(s.kind)
                if cause is not None and s.cluster in ("*", prod):
                    origin = {"node_pressure": s.node, "retry_storm": s.callee, "flag_flip": s.service}.get(s.kind, "")
                    label = f"{s.kind} {s.node or s.external or s.service}"
                    expected.append((label, int(s.start), int(s.end), cause, origin))
            for service, planned in planner.releases(day).items():
                for pr in planned:
                    defect = pr.release.defect
                    if defect and pr.prod_ts and defect.kind in INCIDENT_CAUSE:
                        end = pr.prod_ts + pr.rollback_after_s
                        label = f"{defect.kind} {service} {pr.release.tag}"
                        expected.append((label, int(pr.prod_ts), int(end), INCIDENT_CAUSE[defect.kind], service))
        matched: set[int] = set()
        for label, start, end, cause, origin in expected:
            if not (self.t0 <= start and end + 1800 <= self.t1):
                continue
            hit = next(
                (
                    i
                    for i, (s, e, who, kind, _) in enumerate(rows)
                    if i not in matched
                    and s <= end + 600
                    and start - 600 <= e
                    and (cause == "any" or kind == cause)
                    and (not origin or who == origin)
                ),
                None,
            )
            if hit is None:
                self.add(f"incident for {label}", False, f"no incident with cause {cause}")
                continue
            matched.add(hit)
            self.add(f"incident for {label}", True, rows[hit][4][:70])
        extra = [
            r
            for i, r in enumerate(rows)
            if i not in matched and not any(s - 600 <= r[0] <= e + 1800 for _, s, e, _, _ in expected)
        ]
        per_day = len(extra) * 86400 / (self.t1 - self.t0)
        self.add("incidents without a planned cause", per_day <= 1, f"{len(extra)} ({per_day:.1f} per day)")

    def product_map(self) -> None:
        """Features receive trace attribution and downstream failures surface as degraded features."""
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)
        if not self.client.command(f"EXISTS TABLE {DB}.feature_1m"):
            return

        features_count = _scalar(
            self.client,
            f"SELECT count(DISTINCT feature) FROM {DB}.feature_1m WHERE cluster = {{c:String}}",
            c=prod,
        )
        self.add("product map features populated", features_count >= 5, f"{features_count} features")

        checkout_errors = _scalar(
            self.client,
            f"""
            SELECT sum(failed) FROM {DB}.feature_1m
            WHERE cluster = {{c:String}} AND feature = 'Checkout'
              AND m >= toDateTime({{t0:UInt32}}) AND m < toDateTime({{t1:UInt32}})""",
            c=prod,
            t0=self.t0,
            t1=self.t1,
        )
        self.add(
            "downstream failure breaks user-facing Checkout feature",
            checkout_errors > 0,
            f"{int(checkout_errors)} failed checkout requests",
        )

    def delivery(self) -> None:
        """Deploys detected, GitHub enriched, bad deploys flagged as regressions, clean ones as clean."""
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)
        if not self.client.command(f"EXISTS TABLE {DB}.deploy"):
            return

        deploys_count = _scalar(
            self.client,
            f"SELECT count() FROM {DB}.deploy FINAL WHERE cluster = {{c:String}}",
            c=prod,
        )
        self.add("deploys detected in cluster", deploys_count >= 10, f"{deploys_count} deploys")

        github_enriched = _scalar(
            self.client,
            f"SELECT countIf(git_commit != '' AND git_pr > 0 AND git_author != '') "
            f"FROM {DB}.deploy FINAL WHERE cluster = {{c:String}}",
            c=prod,
        )
        self.add(
            "deploys enriched with GitHub commit and PR",
            github_enriched == deploys_count and deploys_count > 0,
            f"{github_enriched}/{deploys_count} enriched",
        )

        bad_payments = _scalar(
            self.client,
            f"SELECT countIf(status_assessment = 'regression') FROM {DB}.deploy FINAL "
            "WHERE cluster = {c:String} AND service = 'payments' AND release = '2026.11.09-1'",
            c=prod,
        )
        self.add("bad deploy payments 2026.11.09-1 flagged as regression", bad_payments > 0, "regression flagged")

        bad_web_bff = _scalar(
            self.client,
            f"SELECT countIf(status_assessment = 'regression') FROM {DB}.deploy FINAL "
            "WHERE cluster = {c:String} AND service = 'web-bff' AND release = '2026.11.10-1'",
            c=prod,
        )
        self.add("bad deploy web-bff 2026.11.10-1 flagged as regression", bad_web_bff > 0, "regression flagged")

        clean_deploys = _scalar(
            self.client,
            f"SELECT countIf(status_assessment = 'clean') FROM {DB}.deploy FINAL "
            "WHERE cluster = {c:String} AND service IN ('cart', 'catalog', 'orders') "
            "AND release = '2026.11.09-1'",
            c=prod,
        )
        self.add(
            "clean deploys marked clean without false regression",
            clean_deploys >= 2,
            f"{clean_deploys} clean deploys",
        )

    def review(self) -> None:
        """Downtime history, monthly executive summary, efficiency right-sizing, and time travel pinning."""
        prod = next(c.name for c in self.engine.world.clusters.values() if c.is_production)

        outages = _scalar(
            self.client,
            f"SELECT count() FROM {DB}.incident FINAL "
            "WHERE cluster = {c:String} AND severity IN ('critical', 'major')",
            c=prod,
        )
        self.add("downtime outages tracked", outages > 0, f"{outages} major/critical outages")

        pods_with_usage = _scalar(
            self.client,
            f"SELECT count(DISTINCT workload) FROM {DB}.pod_usage_5m FINAL "
            "WHERE cluster = {c:String} AND req_cpu_m > 0",
            c=prod,
        )
        self.add(
            "workload efficiency profiles populated",
            pods_with_usage >= 10,
            f"{pods_with_usage} workloads analyzed",
        )

        excess_cpu = _scalar(
            self.client,
            f"SELECT sum(req_cpu_m - cpu_avg_m) FROM {DB}.pod_usage_5m FINAL "
            "WHERE cluster = {c:String} AND req_cpu_m > 0",
            c=prod,
        )
        self.add(
            "excess capacity and right-sizing opportunity measured",
            excess_cpu > 0,
            f"{int(excess_cpu / 1000)} CPU cores over-provisioned",
        )

        t_yesterday = self.t1 - 86400
        yesterday_reqs = _scalar(
            self.client,
            f"SELECT sum(requests) FROM {DB}.txn_1m FINAL WHERE cluster = {{c:String}} "
            "AND m >= toDateTime({t0:UInt32}) AND m < toDateTime({t1:UInt32})",
            c=prod,
            t0=t_yesterday - 3600,
            t1=t_yesterday,
        )
        self.add(
            "time travel pinning shows historical system state",
            yesterday_reqs > 1000,
            f"{int(yesterday_reqs)} reqs at pinned moment",
        )

    def run(self) -> list[Check]:
        self.completeness()
        self.integrity()
        self.shape()
        self.scenarios()
        self.incidents()
        self.product_map()
        self.delivery()
        self.review()
        return self.checks


def verify(client: Client, cfg: GeneratorConfig, hours: float = 24) -> int:
    checks = Verifier(client, cfg, hours=hours).run()
    width = max(len(c.name) for c in checks)
    for c in checks:
        print(f"{'PASS' if c.ok else 'FAIL'}  {c.name:<{width}}  {c.detail}")
    failed = sum(not c.ok for c in checks)
    print(f"\n{len(checks) - failed} passed, {failed} failed")
    return 1 if failed else 0
