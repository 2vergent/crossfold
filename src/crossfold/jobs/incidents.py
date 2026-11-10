"""Detect incidents from route symptoms and explain each one with ranked evidence."""

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE

BASELINE_S = 24 * 3600
WINDOW_S = 300  # symptoms are judged on sliding 5-minute windows, not single noisy minutes
MIN_FLAGGED = 5  # flagged windows a route needs before it counts as a symptom
MAX_GAP_MIN = 2  # quiet minutes allowed inside one symptom run
JOIN_SLACK_S = 300  # how far apart a caller's and callee's symptoms may start and still be linked
EPISODE_GAP_S = 900  # a service whose symptoms flap within this gap is one episode
NODE_PRESSURE_MIN = 3  # minutes of MemoryPressure before a node becomes an incident
LOOKBACK_EVIDENCE_S = 45 * 60  # how long before an incident a cause may appear
MIN_ROOT_SCORE = 0.4

ERR_FLOOR, ERR_FACTOR, ERR_MIN_FAILED = 0.05, 4.0, 5
LAT_FACTOR, LAT_MIN_EXTRA_MS, LAT_MIN_REQUESTS = 2.0, 30.0, 30
OOM_MIN = 2


@dataclass
class Run:
    """Consecutive flagged minutes on one route."""

    service: str
    route: str
    start: int
    end: int
    last: int = 0
    flagged: int = 0
    signals: set[str] = field(default_factory=set)
    failed: float = 0.0
    requests: float = 0.0
    peak_err: float = 0.0
    peak_p95: float = 0.0
    base_p95: float = 0.0
    base_err: float = 0.0


@dataclass
class Episode:
    """Every symptom run of one service that overlaps in time."""

    service: str
    start: int
    end: int
    runs: list[Run] = field(default_factory=list)
    ooms: int = 0


@dataclass
class Evidence:
    kind: str
    score: float
    summary: str
    at: int
    detail: dict = field(default_factory=dict)


@dataclass
class Incident:
    cluster: str
    episodes: list[Episode]
    origin: str = ""
    evidence: list[Evidence] = field(default_factory=list)
    origin_kind: str = "service"
    extra_services: list[str] = field(default_factory=list)

    @property
    def start(self) -> int:
        return min(e.start for e in self.episodes)

    @property
    def end(self) -> int:
        return max(e.end for e in self.episodes)

    @property
    def services(self) -> list[str]:
        named = {e.service for e in self.episodes if not (self.origin_kind == "node" and e.service == self.origin)}
        return sorted(named | set(self.extra_services))

    @property
    def runs(self) -> list[Run]:
        return [r for e in self.episodes for r in e.runs]


def _ago(seconds: float) -> str:
    minutes = round(abs(seconds) / 60)
    if minutes < 1:
        return "at the same time"
    return f"{minutes} min {'before' if seconds >= 0 else 'after'}"


class Correlator:
    """Finds incidents for one cluster in [a, b), using data around the window as context."""

    def __init__(
        self, client: Client, cluster: str, a: int, b: int, now: int, db: str = DATABASE, raw_db: str = DATABASE
    ):
        self.client = client
        self.cluster = cluster
        self.a, self.b, self.now = a, b, now
        self.db, self.raw = db, raw_db

    def q(self, sql: str, **params) -> list[tuple]:
        sql = sql.replace("{db}", self.db).replace("{raw}", self.raw)
        return self.client.query(sql, parameters={"c": self.cluster, **params}).result_rows

    # -- symptoms -------------------------------------------------------------

    def runs(self) -> list[Run]:
        """Routes whose 5-minute error rate or p95 left their baseline for several minutes."""
        windows = """
            SELECT toUInt32(m) AS t, service, route, sum(req) OVER w AS req5, sum(failed) OVER w AS failed5,
                   quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)(st) OVER w AS q5
            FROM (
                SELECT m, service, route, sum(requests) AS req, sum(failed) AS failed,
                       quantilesTDigestWeightedMergeState(0.5, 0.95, 0.99)(latency) AS st
                FROM {db}.txn_1m FINAL
                WHERE cluster = {c:String} AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32})
                GROUP BY m, service, route
            )
            WINDOW w AS (PARTITION BY service, route ORDER BY m RANGE BETWEEN 240 PRECEDING AND CURRENT ROW)"""
        base = {
            (svc, route): (p95, err)
            for svc, route, p95, err in self.q(
                f"""
                SELECT service, route, quantile(0.5)(q5[2]), sum(failed5) / sum(req5)
                FROM ({windows}) WHERE req5 >= {LAT_MIN_REQUESTS} GROUP BY service, route""",
                x=self.a - BASELINE_S,
                y=self.b,
            )
        }
        rows = self.q(
            f"SELECT t, service, route, req5, failed5, q5[2] FROM ({windows}) ORDER BY service, route, t",
            x=self.a - 3600,
            y=self.b,
        )
        runs: list[Run] = []
        open_runs: dict[tuple[str, str], Run] = {}
        for t, service, route, req, failed, p95 in rows:
            key = (service, route)
            base_p95, base_err = base.get(key, (0.0, 0.0))
            signals = set()
            if failed >= ERR_MIN_FAILED and failed / req >= max(ERR_FLOOR, ERR_FACTOR * base_err):
                signals.add("errors")
            if base_p95 and req >= LAT_MIN_REQUESTS and p95 >= max(LAT_FACTOR * base_p95, base_p95 + LAT_MIN_EXTRA_MS):
                signals.add("latency")
            if not signals:
                continue
            run = open_runs.get(key)
            if run is None or t - run.last > MAX_GAP_MIN * 60:
                if run is not None and run.flagged >= MIN_FLAGGED:
                    runs.append(run)
                run = Run(service, route, t, t, base_p95=base_p95, base_err=base_err)
                open_runs[key] = run
            run.last = t
            # A window stays flagged for 4 minutes after the bad minutes leave it.
            run.end = max(run.start, t - WINDOW_S + 60) + 60
            run.flagged += 1
            run.signals |= signals
            run.failed = max(run.failed, failed)
            run.requests = max(run.requests, req)
            run.peak_err = max(run.peak_err, failed / req)
            run.peak_p95 = max(run.peak_p95, p95)
        runs.extend(r for r in open_runs.values() if r.flagged >= MIN_FLAGGED)
        return runs

    def oom_episodes(self) -> list[Episode]:
        rows = self.q(
            """
            SELECT workload, toUInt32(min(m)), toUInt32(max(m)), sum(ooms) FROM {db}.availability_1m FINAL
            WHERE cluster = {c:String} AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32}) AND ooms > 0
            GROUP BY workload HAVING sum(ooms) >= {n:UInt32}""",
            x=self.a - 3600,
            y=self.b,
            n=OOM_MIN,
        )
        return [Episode(w, int(lo), int(hi) + 60, ooms=int(n)) for w, lo, hi, n in rows]

    # -- grouping ---------------------------------------------------------------

    def edges(self) -> set[tuple[str, str]]:
        rows = self.q(
            """
            SELECT DISTINCT service, peer_service FROM {db}.edge_1m
            WHERE cluster = {c:String} AND peer_service != ''
              AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32})""",
            x=self.a - 3600,
            y=self.b,
        )
        return {(a, b) for a, b in rows}

    @staticmethod
    def episodes(runs: list[Run], ooms: list[Episode]) -> list[Episode]:
        by_service: dict[str, list[Run]] = defaultdict(list)
        for run in runs:
            by_service[run.service].append(run)
        out: list[Episode] = []
        for service, service_runs in by_service.items():
            service_runs.sort(key=lambda r: r.start)
            current: Episode | None = None
            for run in service_runs:
                if current is None or run.start > current.end + EPISODE_GAP_S:
                    current = Episode(service, run.start, run.end)
                    out.append(current)
                current.runs.append(run)
                current.end = max(current.end, run.end)
        for oom in ooms:
            match = next(
                (
                    e
                    for e in out
                    if e.service == oom.service
                    and e.start <= oom.end + JOIN_SLACK_S
                    and oom.start <= e.end + JOIN_SLACK_S
                ),
                None,
            )
            if match:
                match.ooms += oom.ooms
                match.start, match.end = min(match.start, oom.start), max(match.end, oom.end)
            else:
                out.append(oom)
        return out

    @staticmethod
    def weight(ep: Episode) -> float:
        """How strongly an episode is affected: error minutes count double."""
        return sum(r.flagged * (2 if "errors" in r.signals else 1) for r in ep.runs) + 3 * ep.ooms

    @classmethod
    def group(cls, episodes: list[Episode], edges: set[tuple[str, str]], cluster: str) -> list[Incident]:
        """Attach every affected caller to the affected callee most likely driving it; each tree is one incident."""
        cause: dict[int, int] = {}
        for i, caller in enumerate(episodes):
            caller_signals = {s for r in caller.runs for s in r.signals}
            callees = [
                j
                for j, callee in enumerate(episodes)
                if j != i
                and (caller.service, callee.service) in edges
                and callee.runs
                and caller_signals & {s for r in callee.runs for s in r.signals}
                and callee.start <= caller.start + JOIN_SLACK_S
                and caller.start <= callee.end + JOIN_SLACK_S
            ]
            if callees:
                cause[i] = max(callees, key=lambda j: (cls.weight(episodes[j]), -episodes[j].start))

        def root(i: int) -> int:
            seen = set()
            while i in cause and i not in seen:
                seen.add(i)
                i = cause[i]
            return i

        trees: dict[int, list[Episode]] = defaultdict(list)
        for i, ep in enumerate(episodes):
            trees[root(i)].append(ep)
        return [Incident(cluster, eps, origin=episodes[r].service) for r, eps in trees.items()]

    # -- evidence ---------------------------------------------------------------

    def explain(self, inc: Incident) -> list[Evidence]:
        found: list[Evidence] = []
        start, end = inc.start, inc.end
        services = inc.services
        origin_ep = next(e for e in inc.episodes if e.service == inc.origin)
        signals = {s for r in origin_ep.runs for s in r.signals}

        for workload, image, first_seen in self.q(
            """
            SELECT workload, image, toUInt32(min(ts)) AS first_seen FROM {raw}.pod_meta
            WHERE cluster = {c:String} AND workload IN {s:Array(String)}
              AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})
            GROUP BY workload, image
            HAVING first_seen >= {lo:UInt32} AND first_seen <= {hi:UInt32}""",
            s=services,
            x=start - 6 * 3600,
            y=end,
            lo=start - LOOKBACK_EVIDENCE_S,
            hi=start + 180,
        ):
            tag = image.rsplit(":", 1)[-1]
            lead = start - first_seen
            if lead < -60:
                score = 0.3  # shipped after the symptoms began: context, not cause
            else:
                score = (0.75 if workload == inc.origin else 0.5) + (0.1 if lead <= 900 else 0)
            detail = {"service": workload, "release": tag, "image": image}
            what = f"{workload} rolled out {tag} {_ago(lead)} the symptoms started"
            if origin_ep.ooms and workload == inc.origin:
                what += f"; its pods were OOMKilled {origin_ep.ooms} times"
            found.append(Evidence("deploy", min(score, 0.98), what, int(first_seen), detail))

        for host, calls, failed, p95, base_p95, base_failed, base_calls in self.q(
            """
            SELECT peer_host,
                   sumIf(calls, m >= toDateTime({s0:UInt32})), sumIf(failed, m >= toDateTime({s0:UInt32})),
                   quantilesTDigestWeightedMergeIf(0.5, 0.95, 0.99)(latency, m >= toDateTime({s0:UInt32}))[2],
                   quantilesTDigestWeightedMergeIf(0.5, 0.95, 0.99)(latency, m < toDateTime({s0:UInt32}))[2],
                   sumIf(failed, m < toDateTime({s0:UInt32})), sumIf(calls, m < toDateTime({s0:UInt32}))
            FROM {db}.edge_1m FINAL
            WHERE cluster = {c:String} AND service IN {s:Array(String)} AND peer_service = ''
              AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32})
            GROUP BY peer_host""",
            s=services,
            s0=start,
            x=start - 3 * 3600,
            y=end,
        ):
            if not calls or not base_calls or not base_p95:
                continue
            ratio, err, base_err = p95 / base_p95, failed / calls, base_failed / base_calls
            if ratio >= 2 or (failed >= 3 and err >= max(0.05, 5 * base_err)):
                parts = []
                if ratio >= 2:
                    parts.append(f"p95 {ratio:.1f}x slower")
                if err >= 0.01:
                    parts.append(f"{100 * err:.0f} % of calls failed")
                found.append(
                    Evidence(
                        "dependency",
                        0.9,
                        f"{host}: {', '.join(parts)}",
                        start,
                        {"host": host, "p95_ratio": ratio, "error_rate": err},
                    )
                )

        nodes = self.q(
            """
            SELECT n.node, max(n.mem_pressure), count(DISTINCT p.workload)
            FROM {raw}.node_meta AS n FINAL
            INNER JOIN (SELECT DISTINCT node, workload FROM {raw}.pod_meta
                        WHERE cluster = {c:String} AND workload IN {s:Array(String)}
                          AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})) AS p ON p.node = n.node
            WHERE n.cluster = {c:String} AND n.ts >= toDateTime({x:UInt32}) AND n.ts < toDateTime({y:UInt32})
            GROUP BY n.node HAVING max(n.mem_pressure) = 1""",
            s=services,
            x=start - 600,
            y=end,
        )
        for node, _, n_services in nodes:
            evicted = self.q(
                """
                SELECT count() FROM {raw}.k8s_event FINAL WHERE cluster = {c:String} AND reason = 'Evicted'
                  AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})
                  AND involved_name IN (SELECT DISTINCT pod FROM {raw}.pod_meta WHERE cluster = {c:String}
                                        AND node = {n:String} AND ts >= toDateTime({x:UInt32}) - 600
                                        AND ts < toDateTime({y:UInt32}))""",
                n=node,
                x=start - 600,
                y=end,
            )[0][0]
            what = f"node {node} ran out of memory while serving {n_services} affected service(s)"
            if evicted:
                what += f"; {evicted} pods were evicted"
            score = 0.85 if signals <= {"latency"} else 0.6
            found.append(Evidence("node", score, what, start, {"node": node, "evicted": int(evicted)}))

        for ts, kind, target, summary, author in self.q(
            """
            SELECT toUInt32(ts), kind, target, summary, author FROM {raw}.change_event FINAL
            WHERE cluster = {c:String} AND target IN {s:Array(String)}
              AND ts >= toDateTime({lo:UInt32}) AND ts <= toDateTime({hi:UInt32})""",
            s=services,
            lo=start - LOOKBACK_EVIDENCE_S,
            hi=start + 180,
        ):
            score = 0.8 if kind == "flag" else 0.45
            found.append(
                Evidence(
                    "change",
                    score,
                    f"{summary} on {target} by {author}, {_ago(start - ts)} the symptoms started",
                    int(ts),
                    {"kind": kind, "target": target},
                )
            )

        if origin_ep.ooms:
            found.extend(self.leaking_release(inc.origin, start, end, origin_ep.ooms))
        if origin_ep.ooms and not any(e.kind == "deploy" for e in found):
            found.append(
                Evidence(
                    "oom",
                    0.6,
                    f"{inc.origin} pods were OOMKilled {origin_ep.ooms} times",
                    start,
                    {"ooms": origin_ep.ooms},
                )
            )

        heavy = self.q(
            """
            SELECT user_id, sum(sample_weight) AS n, n / (SELECT sum(sample_weight) FROM {raw}.span
                WHERE cluster = {c:String} AND service = {o:String} AND kind = 'server'
                  AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})) AS share
            FROM {raw}.span WHERE cluster = {c:String} AND service = {o:String} AND kind = 'server' AND user_id != ''
              AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})
            GROUP BY user_id ORDER BY n DESC LIMIT 1""",
            o=inc.origin,
            x=start,
            y=end,
        )
        if heavy and heavy[0][2] >= 0.3 and heavy[0][1] >= 100:
            user, n, share = heavy[0]
            found.append(
                Evidence(
                    "traffic",
                    0.6,
                    f"{user} sent {100 * share:.0f} % of {inc.origin} requests",
                    start,
                    {"user": user, "share": share},
                )
            )

        found.extend(self.retries(inc))
        return sorted(found, key=lambda e: -e.score)

    def leaking_release(self, service: str, start: int, end: int, ooms: int) -> list[Evidence]:
        """If every OOMKilled pod ran one recently shipped image, that release is the likely leak."""
        rows = self.q(
            """
            SELECT any(image), uniqExact(image),
                   (SELECT toUInt32(min(ts)) FROM {raw}.pod_meta WHERE cluster = {c:String} AND workload = {s:String}
                      AND image = (SELECT any(image) FROM {raw}.pod_meta WHERE cluster = {c:String}
                                   AND workload = {s:String} AND last_restart_reason = 'OOMKilled'
                                   AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32}))
                      AND ts >= toDateTime({x:UInt32}) - 86400)
            FROM {raw}.pod_meta WHERE cluster = {c:String} AND workload = {s:String}
              AND last_restart_reason = 'OOMKilled' AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})
            HAVING count() > 0""",
            s=service,
            x=start,
            y=end + 120,
        )
        if not rows or rows[0][1] != 1:
            return []
        image, _, first_seen = rows[0]
        if not first_seen or start - first_seen > 86400 - 3600:
            return []
        tag = image.rsplit(":", 1)[-1]
        return [
            Evidence(
                "deploy",
                0.9,
                f"{service} {tag} leaks memory: rolled out {_ago(start - first_seen)} the first OOM kill, "
                f"{ooms} OOM kills since",
                int(first_seen),
                {"service": service, "release": tag, "image": image, "ooms": ooms},
            )
        ]

    def node_incidents(self) -> list[Incident]:
        """Nodes that sat under MemoryPressure, with the workloads that ran on them."""
        out = []
        pressured: dict[str, list[int]] = defaultdict(list)
        for node, t in self.q(
            """
            SELECT node, toUInt32(ts) FROM {raw}.node_meta FINAL
            WHERE cluster = {c:String} AND mem_pressure = 1
              AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32}) ORDER BY node, ts""",
            x=self.a - 3600,
            y=self.b,
        ):
            pressured[node].append(int(t))
        spells = []
        for node, times in pressured.items():
            lo = prev = times[0]
            for t in times[1:] + [None]:
                if t is None or t - prev > EPISODE_GAP_S:
                    minutes = sum(1 for x in times if lo <= x <= prev)
                    if minutes >= NODE_PRESSURE_MIN:
                        spells.append((node, lo, prev, minutes))
                    lo = t
                prev = t if t is not None else prev
        for node, lo, hi, minutes in spells:
            workloads = [
                w
                for (w,) in self.q(
                    """
                SELECT DISTINCT workload FROM {raw}.pod_meta WHERE cluster = {c:String} AND node = {n:String}
                  AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32}) ORDER BY workload""",
                    n=node,
                    x=lo,
                    y=hi + 60,
                )
            ]
            evicted = self.q(
                """
                SELECT count() FROM {raw}.k8s_event FINAL WHERE cluster = {c:String} AND reason = 'Evicted'
                  AND ts >= toDateTime({x:UInt32}) AND ts < toDateTime({y:UInt32})""",
                x=lo - 60,
                y=hi + 120,
            )[0][0]
            what = f"node {node} was under memory pressure for {minutes} min"
            if evicted:
                what += f" and evicted {evicted} pods"
            if workloads:
                what += f"; it ran {', '.join(workloads)}"
            inc = Incident(
                self.cluster,
                [Episode(node, int(lo), int(hi) + 60)],
                origin=node,
                origin_kind="node",
                extra_services=workloads,
            )
            inc.evidence = [
                Evidence("node", 0.95, what, int(lo), {"node": node, "evicted": int(evicted), "minutes": int(minutes)})
            ]
            out.append(inc)
        return out

    def retries(self, inc: Incident) -> list[Evidence]:
        """Callers whose calls per request to the origin jumped: retry amplification."""
        out = []
        for caller, now_ratio, base_ratio in self.q(
            """
            SELECT e.service,
                   sumIf(e.calls, e.m >= toDateTime({s0:UInt32})) / greatest(any(t.during), 1),
                   sumIf(e.calls, e.m < toDateTime({s0:UInt32})) / greatest(any(t.before), 1)
            FROM {db}.edge_1m AS e FINAL
            INNER JOIN (SELECT service, sumIf(requests, m >= toDateTime({s0:UInt32})) AS during,
                               sumIf(requests, m < toDateTime({s0:UInt32})) AS before
                        FROM {db}.txn_1m FINAL WHERE cluster = {c:String}
                          AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32})
                        GROUP BY service) AS t ON t.service = e.service
            WHERE e.cluster = {c:String} AND e.peer_service = {o:String}
              AND e.m >= toDateTime({x:UInt32}) AND e.m < toDateTime({y:UInt32})
            GROUP BY e.service""",
            o=inc.origin,
            s0=inc.start,
            x=inc.start - 3600,
            y=inc.end,
        ):
            if base_ratio and now_ratio / base_ratio >= 1.5:
                out.append(
                    Evidence(
                        "retries",
                        0.3,
                        f"{caller} retried calls to {inc.origin}: {now_ratio / base_ratio:.1f}x calls per request",
                        inc.start,
                        {"caller": caller, "amplification": now_ratio / base_ratio},
                    )
                )
        return out

    # -- assembly ---------------------------------------------------------------

    def detect(self) -> list[Incident]:
        edges = self.edges()
        incidents = self.group(self.episodes(self.runs(), self.oom_episodes()), edges, self.cluster)
        for inc in incidents:
            inc.evidence = self.explain(inc)
        return self.merge_by_node(self.node_incidents() + incidents)

    @staticmethod
    def merge_by_node(incidents: list[Incident]) -> list[Incident]:
        """Fold service incidents explained by a pressured node into that node's incident."""
        nodes = [i for i in incidents if i.origin_kind == "node"]
        out = list(nodes)
        for inc in incidents:
            if inc.origin_kind == "node":
                continue
            top = inc.evidence[0] if inc.evidence else None
            node = top.detail.get("node") if top and top.kind == "node" else None
            host = next(
                (
                    n
                    for n in nodes
                    if n.origin == node and inc.start <= n.end + JOIN_SLACK_S and n.start <= inc.end + JOIN_SLACK_S
                ),
                None,
            )
            if host:
                host.episodes.extend(inc.episodes)
            else:
                out.append(inc)
        return out

    def entry_routes(self) -> set[tuple[str, str]]:
        rows = self.q(
            """
            SELECT DISTINCT service, route FROM {db}.txn_1m
            WHERE cluster = {c:String} AND roots > 0 AND m >= toDateTime({x:UInt32}) AND m < toDateTime({y:UInt32})""",
            x=self.a - 3600,
            y=self.b,
        )
        return {(s, r) for s, r in rows}

    def rows(self, incidents: list[Incident]) -> list[list]:
        out = []
        entries = self.entry_routes()
        for inc in incidents:
            if not self.a <= inc.start < self.b:
                continue
            runs = inc.runs
            top = inc.evidence[0] if inc.evidence and inc.evidence[0].score >= MIN_ROOT_SCORE else None
            peak_err = max((r.peak_err for r in runs), default=0.0)
            peak_ratio = max((r.peak_p95 / r.base_p95 for r in runs if r.base_p95), default=0.0)
            entry = any((r.service, r.route) in entries for r in runs)
            if peak_err >= 0.25:
                severity = "critical"
            elif peak_err >= 0.05 or peak_ratio >= 2.5 or (entry and runs):
                severity = "major"
            else:
                severity = "minor"
            signals = {s for r in runs for s in r.signals} or {"pressure" if inc.origin_kind == "node" else "restarts"}
            signal = "errors" if "errors" in signals else next(iter(sorted(signals)))
            status = "open" if inc.end >= self.now - 300 else "resolved"
            symptoms = [
                {
                    "service": r.service,
                    "route": r.route,
                    "signals": sorted(r.signals),
                    "start": r.start,
                    "end": r.end,
                    "minutes": r.flagged,
                    "peak_error_rate": round(r.peak_err, 4),
                    "peak_p95_ms": round(r.peak_p95, 1),
                    "base_p95_ms": round(r.base_p95, 1),
                    "failed": round(r.failed),
                    "requests": round(r.requests),
                }
                for r in sorted(runs, key=lambda r: r.start)
            ]
            key = f"{self.cluster}|{inc.origin}|{inc.start // 60}".encode()
            iid = f"inc-{hashlib.blake2b(key, digest_size=8).hexdigest()}"
            out.append(
                [
                    iid,
                    self.cluster,
                    _dt(inc.start),
                    _dt(inc.end),
                    status,
                    severity,
                    signal,
                    inc.origin_kind,
                    inc.origin,
                    inc.services,
                    sorted({f"{r.service} {r.route}" for r in runs}),
                    top.kind if top else "unknown",
                    top.summary if top else "No deploy, dependency, node, change or traffic evidence explains this",
                    json.dumps([e.__dict__ for e in inc.evidence]),
                    json.dumps(symptoms),
                ]
            )
        return out


COLUMNS = [
    "id",
    "cluster",
    "started_at",
    "ended_at",
    "status",
    "severity",
    "signal",
    "origin_kind",
    "origin_service",
    "affected_services",
    "affected_routes",
    "root_kind",
    "root_summary",
    "evidence_json",
    "symptoms_json",
]


def _dt(ts: int) -> datetime:
    return datetime.fromtimestamp(ts, UTC)


def run_incidents(
    client: Client, cluster: str, a: int, b: int, now: int, db: str = DATABASE, raw_db: str = DATABASE
) -> int:
    """Recompute the incidents that started in [a, b) for one cluster; returns how many were written."""
    correlator = Correlator(client, cluster, a, b, now, db, raw_db)
    rows = correlator.rows(correlator.detect())
    client.command(
        f"DELETE FROM {db}.incident WHERE cluster = {{c:String}} "
        "AND started_at >= toDateTime({a:UInt32}) AND started_at < toDateTime({b:UInt32})",
        parameters={"c": cluster, "a": a, "b": b},
    )
    if rows:
        client.insert(f"{db}.incident", rows, column_names=COLUMNS)
    return len(rows)
