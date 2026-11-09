"""One minute of requests: traces of server and client spans, plus error events."""

import bisect
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import lru_cache

from crossfold.generator.plan import Planner, Scenario
from crossfold.generator.rand import hex_id, poisson, short_id, stable_hash, stream
from crossfold.generator.topology import Pod, Topology
from crossfold.generator.world import Call, Route, World

USER_POOL = 20000
SPAN_COLUMNS = (
    "ts",
    "cluster",
    "environment",
    "trace_id",
    "span_id",
    "parent_span_id",
    "kind",
    "is_trace_root",
    "service",
    "pod",
    "release",
    "route",
    "http_method",
    "http_status",
    "status",
    "duration_ms",
    "peer_service",
    "peer_host",
    "user_id",
    "sample_weight",
)
ERROR_COLUMNS = (
    "ts",
    "event_id",
    "cluster",
    "environment",
    "service",
    "pod",
    "release",
    "route",
    "trace_id",
    "fingerprint",
    "title",
    "level",
    "user_id",
    "sample_weight",
)


@lru_cache(maxsize=USER_POOL + 64)
def user_id(index: int) -> str:
    return f"user-{short_id('user', index, length=8)}"


def load_factor(world: World, t: float) -> float:
    """Expected share of peak traffic at t from the daily and weekly profiles."""
    local = datetime.fromtimestamp(t, world.tz)
    h = local.hour + local.minute / 60
    lo = world.daily_profile[int(h) % 24]
    hi = world.daily_profile[(int(h) + 1) % 24]
    return (lo + (hi - lo) * (h - int(h))) * world.weekly_profile[local.weekday()]


@dataclass(slots=True)
class Effects:
    """Scenario effects active during one minute on one cluster."""

    node_latency: dict[str, float] = field(default_factory=dict)
    external: dict[str, Scenario] = field(default_factory=dict)
    callee_error: dict[str, float] = field(default_factory=dict)
    retries: dict[tuple[str, str], int] = field(default_factory=dict)
    route_error: dict[tuple[str, str], float] = field(default_factory=dict)
    heavy: list[Scenario] = field(default_factory=list)


def effects_at(planner: Planner, cluster: str, t: float) -> Effects:
    fx = Effects()
    for s in planner.active(cluster, t):
        if s.kind == "node_pressure":
            fx.node_latency[s.node] = s.latency_mult
        elif s.kind == "dependency_slowdown":
            fx.external[s.external] = s
        elif s.kind == "retry_storm":
            fx.callee_error[s.callee] = fx.callee_error.get(s.callee, 0) + s.error_add
            fx.retries[(s.service, s.callee)] = s.retries
        elif s.kind == "flag_flip":
            key = (s.service, s.route)
            fx.route_error[key] = fx.route_error.get(key, 0) + s.error_add
        elif s.kind == "heavy_caller":
            fx.heavy.append(s)
    return fx


@dataclass(slots=True)
class Failure:
    title: str
    status: int


class MinuteTraffic:
    """Generates every trace that starts within one minute on one cluster."""

    def __init__(
        self,
        world: World,
        planner: Planner,
        topo: Topology,
        cluster: str,
        minute: int,
        traffic_scale: float,
        noise: float,
        sample_weight: float = 1.0,
    ):
        self.world = world
        self.cluster = world.clusters[cluster]
        self.minute = minute
        self.weight = sample_weight
        seed = planner.cfg.seed
        self.rng = stream(seed, "traffic", cluster, minute)
        self.fx = effects_at(planner, cluster, minute + 30)
        # Two snapshots per minute keep each request within 15 s of the pod set that served it.
        self.snapshots: tuple[dict[str, list[Pod]], ...] = tuple(
            {name: [p for p in topo.pods(cluster, name, minute + offset) if p.ready] for name in world.services}
            for offset in (15, 45)
        )
        self.ready = self.snapshots[0]
        load = load_factor(world, minute)
        self.latency_load = 1 + 0.3 * load * load
        hour_rng = stream(seed, "wander", cluster, minute // 3600)
        wander = hour_rng.lognormvariate(0, 0.07 * noise)
        jitter = self.rng.lognormvariate(0, 0.05 * noise)
        self.rate = world.peak_rps * self.cluster.traffic_share * traffic_scale * load * wander * jitter
        self.entries = world.entries
        acc, self.cum = 0.0, []
        for r in self.entries:
            acc += r.entry
            self.cum.append(acc)
        self.spans: list[tuple] = []
        self.errors: list[tuple] = []
        self.requests_by_pod: Counter[str] = Counter()
        self.backing_calls: Counter[str] = Counter()

    # -- driving ------------------------------------------------------------

    def run(self, sample_every: int = 1) -> "MinuteTraffic":
        """Generate the minute's traces; sample_every > 1 keeps one trace in N."""
        rng = self.rng
        n = poisson(rng, self.rate * 60 / sample_every)
        total = self.cum[-1]
        for _ in range(n):
            route = self.entries[bisect.bisect_left(self.cum, rng.random() * total)]
            user = "" if route.kind == "consumer" else user_id(int(USER_POOL * rng.random() ** 2.4))
            self.trace(route, self.minute * 1000 + rng.random() * 60000, user)
        for s in self.fx.heavy:
            route = self.world.route(s.service, s.route)
            for _ in range(poisson(rng, s.extra_rps * 60 / sample_every)):
                self.trace(route, self.minute * 1000 + rng.random() * 60000, s.user)
        return self

    def trace(self, route: Route, start_ms: float, user: str) -> None:
        trace_id = hex_id(self.rng, 128)
        self.ready = self.snapshots[0 if start_ms < (self.minute + 30) * 1000 else 1]
        result = self.server(route, start_ms, "", trace_id, user, root=True)
        if result is None:
            # Nothing ready to take the request: the edge answers 503 itself.
            self.span(
                start_ms,
                trace_id,
                hex_id(self.rng, 64),
                "",
                "server",
                1,
                route.service,
                "",
                "",
                route.name,
                route.method,
                503,
                "error",
                1.0,
                "",
                "",
                user,
            )

    # -- spans --------------------------------------------------------------

    def span(
        self,
        start_ms,
        trace_id,
        span_id,
        parent_id,
        kind,
        is_root,
        service,
        pod,
        release,
        route,
        method,
        http_status,
        status,
        duration_ms,
        peer_service,
        peer_host,
        user,
    ) -> None:
        self.spans.append(
            (
                datetime.fromtimestamp(start_ms / 1000, UTC),
                self.cluster.name,
                self.cluster.environment,
                trace_id,
                span_id,
                parent_id,
                kind,
                is_root,
                service,
                pod,
                release,
                route,
                method,
                http_status,
                status,
                round(duration_ms, 3),
                peer_service,
                peer_host,
                user,
                self.weight,
            )
        )

    def error(self, at_ms, pod: Pod, route: Route, trace_id: str, title: str, user: str) -> None:
        kind = title.split(":", 1)[0]
        self.errors.append(
            (
                datetime.fromtimestamp(at_ms / 1000, UTC),
                hex_id(self.rng, 128),
                self.cluster.name,
                self.cluster.environment,
                pod.service,
                pod.name,
                pod.release.tag,
                route.name,
                trace_id,
                f"{stable_hash(pod.service, route.name, kind):016x}",
                title,
                "error",
                user,
                self.weight,
            )
        )

    def server(
        self, route: Route, start: float, parent_id: str, trace_id: str, user: str, root: bool = False
    ) -> tuple[float, int, Failure | None] | None:
        """Handle one request on a ready pod; returns (end_ms, status, failure) or None if none is ready."""
        pods = self.ready[route.service]
        if not pods:
            return None
        rng = self.rng
        pod = pods[rng.randrange(len(pods))]
        self.requests_by_pod[pod.name] += 1
        span_id = hex_id(rng, 64)
        defect = pod.release.defect
        affected = defect is not None and route.name in defect.routes
        mult = self.latency_load * self.fx.node_latency.get(pod.node, 1.0)
        error_rate = (
            route.error_rate
            + self.fx.callee_error.get(route.service, 0)
            + self.fx.route_error.get((route.service, route.name), 0)
        )
        own = rng.lognormvariate(route.latency.mu, route.latency.sigma) * mult
        regressed = affected and defect.kind == "bad_deploy"
        if regressed:
            error_rate += defect.error_add
        http = route.kind == "server"
        status, failure = (200 if http else 0), None

        if route.client_error_rate and rng.random() < route.client_error_rate:
            status = route.client_status
            end = start + own * 0.6
        else:
            t = start + own * 0.25
            for group in route.call_groups:
                group_start, group_end = t, t
                for call in group:
                    if call.p < 1 and rng.random() >= call.p:
                        continue
                    count = call.count
                    if affected and defect.kind == "n_plus_one" and call is route.calls[defect.call_index]:
                        count *= defect.call_mult
                    for _ in range(count):
                        call_end, call_failure = self.client(
                            pod, call, group_start if call.parallel else t, span_id, trace_id, user
                        )
                        if call.parallel:
                            group_end = max(group_end, call_end)
                        else:
                            t = call_end
                        if call_failure and not call.optional:
                            failure = failure or call_failure
                            break
                t = max(t, group_end)
                if failure:
                    break
            end = t + own * 0.75
            if failure:
                status = failure.status if http else 0
            elif rng.random() < error_rate:
                failure = Failure(self.own_error(route), 500)
                status = 500 if http else 0

        if regressed:
            # The regression stretches the whole request; the extra time comes after the child calls.
            end = start + (end - start) * defect.latency_mult
        ok = failure is None
        self.span(
            start,
            trace_id,
            span_id,
            parent_id,
            "consumer" if not http else "server",
            int(root),
            route.service,
            pod.name,
            pod.release.tag,
            route.name,
            route.method,
            status,
            "ok" if ok else "error",
            end - start,
            "",
            "",
            user,
        )
        if not ok:
            self.error(end, pod, route, trace_id, failure.title, user)
        return end, status, failure

    def own_error(self, route: Route) -> str:
        if route.errors and self.rng.random() < 0.75:
            return self.rng.choice(route.errors)
        return f"InternalServerError: unhandled exception in {route.name}"

    def client(
        self, pod: Pod, call: Call, start: float, parent_id: str, trace_id: str, user: str
    ) -> tuple[float, Failure | None]:
        """Make one outbound call, retrying while a retry storm is active; returns (end_ms, failure)."""
        rng = self.rng
        attempts = 1 + self.fx.retries.get((pod.service, call.to), 0)
        t, failure = start, None
        for attempt in range(attempts):
            span_id = hex_id(rng, 64)
            if call.external:
                ext = self.world.externals[call.to]
                slow = self.fx.external.get(call.to)
                duration = rng.lognormvariate(ext.latency.mu, ext.latency.sigma) * (slow.latency_mult if slow else 1)
                status, failure = (200 if ext.method else 0), None
                if slow and rng.random() < slow.timeout_prob:
                    duration = slow.timeout_ms
                    status = 504 if ext.method else 0
                    failure = Failure(f"TimeoutError: {ext.host} did not respond within {int(duration)} ms", 504)
                elif rng.random() < ext.error_rate:
                    duration *= 0.4
                    status = ext.status_on_error
                    title = (
                        f"ExternalServiceError: {ext.host} returned {status}"
                        if ext.method
                        else f"DatabaseError: query on {ext.host} failed"
                    )
                    failure = Failure(title, 502)
                if ext.backed_by:
                    self.backing_calls[ext.backed_by] += 1
                self.span(
                    t,
                    trace_id,
                    span_id,
                    parent_id,
                    "client",
                    0,
                    pod.service,
                    pod.name,
                    pod.release.tag,
                    ext.operation,
                    ext.method,
                    status,
                    "error" if failure else "ok",
                    duration,
                    "",
                    ext.host,
                    user,
                )
            else:
                callee = self.world.services[call.to]
                route = callee.routes[call.route]
                net = 0.3 + rng.random() * 1.2
                result = self.server(route, t + net / 2, span_id, trace_id, user)
                if result is None:
                    duration, status = 1 + rng.random(), 503
                    failure = Failure(f"ConnectionRefused: no healthy upstream for {call.to}", 503)
                else:
                    end, status, callee_failure = result
                    duration = end - t + net / 2
                    failure = None
                    if callee_failure:
                        code = 504 if callee_failure.status == 504 else 502
                        failure = Failure(f"UpstreamError: {call.to} {call.route} returned {status}", code)
                self.span(
                    t,
                    trace_id,
                    span_id,
                    parent_id,
                    "client",
                    0,
                    pod.service,
                    pod.name,
                    pod.release.tag,
                    call.route,
                    route.method,
                    status,
                    "error" if failure else "ok",
                    duration,
                    call.to,
                    callee.dns,
                    user,
                )
            t += duration
            if failure is None:
                return t, None
            if attempt < attempts - 1:
                t += 20 + rng.random() * 30
        return t, failure


def expected_rate(world: World, cluster: str, t: float, traffic_scale: float) -> float:
    """Entry requests per second before noise, for docs and checks."""
    return world.peak_rps * world.clusters[cluster].traffic_share * traffic_scale * load_factor(world, t)
