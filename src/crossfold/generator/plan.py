"""Day plans for releases, defects and scenarios, each a pure function of the seed and local date."""

import bisect
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import lru_cache

from crossfold.generator.config import DAILY_RATES, DEFECT_SHARES, GeneratorConfig
from crossfold.generator.rand import poisson, short_id, stream
from crossfold.generator.world import Cluster, World

LOOKBACK_DAYS = 120
BASELINE_TAG = "2026.01.05-1"

FLAG_WORDS = ("new-ranking", "fast-path", "bulk-pricing", "async-writes", "rules-v2", "smart-retry")
CONFIG_CHANGES = (
    "Raise connection pool size to 40",
    "Lower cache TTL to 120 s",
    "Increase worker concurrency to 8",
    "Rotate TLS certificate",
    "Sample request logs at 5 %",
    "Raise HTTP client timeout to 8 s",
)


@dataclass(frozen=True, slots=True)
class Defect:
    kind: str
    routes: tuple[str, ...] = ()
    latency_mult: float = 1.0
    error_add: float = 0.0
    leak_minutes: float = 0.0
    call_index: int = -1
    call_mult: int = 1


@dataclass(frozen=True, slots=True)
class Release:
    service: str
    tag: str
    defect: Defect | None = None


@dataclass(frozen=True, slots=True)
class PlannedRelease:
    release: Release
    staging_ts: float
    prod_ts: float | None
    rollback_after_s: float


@dataclass(frozen=True, slots=True)
class DeployEvent:
    ts: float
    kind: str  # deploy | rollback
    release: Release | None = None
    target_ts: float = 0.0


@dataclass(frozen=True, slots=True)
class Rollout:
    """The release a workload runs at a moment, and the one it replaced."""

    started_at: float | None
    release: Release
    previous_started_at: float | None
    previous: Release | None
    kind: str


@dataclass(frozen=True, slots=True)
class Scenario:
    kind: str
    cluster: str
    start: float
    end: float
    node: str = ""
    external: str = ""
    service: str = ""
    route: str = ""
    callee: str = ""
    user: str = ""
    flag: str = ""
    summary: str = ""
    latency_mult: float = 1.0
    error_add: float = 0.0
    timeout_prob: float = 0.0
    timeout_ms: float = 0.0
    extra_rps: float = 0.0
    evict_at: float = 0.0
    evict_share: float = 0.0
    retries: int = 0


def node_name(cluster: str, pool: str, index: int) -> str:
    return f"{pool}-pool-{short_id(cluster, pool)}-{index}"


class Planner:
    """Answers what was deployed and which scenarios were active at any moment."""

    def __init__(self, world: World, cfg: GeneratorConfig):
        self.world = world
        self.cfg = cfg
        self.releases = lru_cache(maxsize=512)(self._releases)
        self.scenarios = lru_cache(maxsize=512)(self._scenarios)
        self._timeline = lru_cache(maxsize=4096)(self._timeline_uncached)
        self.rollout = lru_cache(maxsize=65536)(self._rollout)

    # -- time helpers -------------------------------------------------------

    def local_date(self, ts: float) -> date:
        return datetime.fromtimestamp(ts, self.world.tz).date()

    def local_ts(self, d: date, hours: float) -> float:
        midnight = datetime(d.year, d.month, d.day, tzinfo=self.world.tz)
        return (midnight + timedelta(hours=hours)).timestamp()

    # -- releases -----------------------------------------------------------

    def _releases(self, d: date) -> dict[str, tuple[PlannedRelease, ...]]:
        rng = stream(self.cfg.seed, "releases", d.isoformat())
        weekday = d.weekday() < 5
        out: dict[str, tuple[PlannedRelease, ...]] = {}
        for svc in sorted(self.world.services.values(), key=lambda s: s.name):
            if not svc.deploys:
                continue
            mean = self.cfg.deploys_per_day * (1.0 if weekday else 0.08)
            n = min(3, poisson(rng, mean))
            hours = sorted(rng.uniform(9.5, 17.5) for _ in range(n))
            planned = []
            for k, h in enumerate(hours):
                tag = f"{d:%Y.%m.%d}-{k + 1}"
                defect, rollback_after = self._defect(svc.name, tag, rng.random())
                staging_ts = self.local_ts(d, h)
                promote = rng.random() < 0.9
                prod_ts = staging_ts + rng.uniform(1.5, 5.0) * 3600 if promote else None
                planned.append(PlannedRelease(Release(svc.name, tag, defect), staging_ts, prod_ts, rollback_after))
            out[svc.name] = tuple(planned)
        return out

    def _defect(self, service: str, tag: str, u: float) -> tuple[Defect | None, float]:
        """Pick a defect for a release from the configured shares, with its parameters."""
        routes = list(self.world.services[service].routes.values())
        if not routes:
            return None, 0.0
        rng = stream(self.cfg.seed, "defect", service, tag)
        acc = 0.0
        for kind in DEFECT_SHARES:
            acc += self.cfg.rate(kind)
            if u >= acc:
                continue
            if kind == "bad_deploy":
                chosen = rng.sample(routes, k=min(len(routes), rng.choice((1, 1, 2))))
                defect = Defect(
                    kind,
                    routes=tuple(r.name for r in chosen),
                    latency_mult=rng.uniform(1.8, 3.2),
                    error_add=rng.uniform(0.02, 0.10),
                )
                return defect, rng.uniform(25, 70) * 60
            if kind == "memory_leak":
                return Defect(kind, leak_minutes=rng.uniform(35, 95)), rng.uniform(150, 420) * 60

            def db_call(route) -> int:
                return next(
                    (i for i, c in enumerate(route.calls) if c.external and self.world.externals[c.to].backed_by), -1
                )

            with_db = [r for r in routes if db_call(r) >= 0]
            if not with_db:
                return None, 0.0
            route = rng.choice(with_db)
            index = db_call(route)
            defect = Defect(kind, routes=(route.name,), call_index=index, call_mult=rng.randint(8, 20))
            return defect, rng.uniform(240, 720) * 60
        return None, 0.0

    def release_by_tag(self, service: str, tag: str) -> Release:
        """Find the release behind a tag by re-deriving its day plan."""
        if tag == BASELINE_TAG or not self.world.services[service].deploys:
            return Release(service, tag)
        d = datetime.strptime(tag.split("-")[0], "%Y.%m.%d").date()
        for planned in self.releases(d).get(service, ()):
            if planned.release.tag == tag:
                return planned.release
        return Release(service, tag)

    def _day_events(self, cluster: Cluster, service: str, d: date) -> list[DeployEvent]:
        events = []
        for planned in self.releases(d).get(service, ()):
            ts = planned.staging_ts if cluster.environment == "staging" else planned.prod_ts
            if ts is None:
                continue
            events.append(DeployEvent(ts, "deploy", planned.release))
            if planned.release.defect and planned.rollback_after_s and cluster.is_production:
                events.append(DeployEvent(ts + planned.rollback_after_s, "rollback", target_ts=ts))
        return events

    def _timeline_uncached(self, cluster_name: str, service: str, d: date) -> tuple[list[float], list]:
        cluster = self.world.clusters[cluster_name]
        events: list[DeployEvent] = []
        for back in range(LOOKBACK_DAYS, -1, -1):
            events.extend(self._day_events(cluster, service, d - timedelta(days=back)))
        events.sort(key=lambda e: e.ts)
        return [e.ts for e in events], events

    def _current_event(self, cluster: str, service: str, t: float) -> DeployEvent | None:
        """Latest valid deploy or rollback at or before t."""
        times, events = self._timeline(cluster, service, self.local_date(t))
        i = bisect.bisect_right(times, t) - 1
        while i >= 0:
            ev = events[i]
            if ev.kind == "deploy":
                return ev
            # A rollback counts only if the deploy it reverts is still the latest deploy.
            j = i - 1
            while j >= 0 and events[j].kind != "deploy":
                j -= 1
            if j >= 0 and events[j].ts == ev.target_ts:
                return ev
            i -= 1
        return None

    def _release_at(self, cluster: str, service: str, t: float) -> tuple[float | None, Release, str]:
        svc = self.world.services[service]
        if not svc.deploys:
            return None, Release(service, svc.image.rsplit(":", 1)[-1]), "static"
        ev = self._current_event(cluster, service, t)
        if ev is None:
            return None, Release(service, BASELINE_TAG), "baseline"
        if ev.kind == "deploy":
            return ev.ts, ev.release, "deploy"
        _, reverted_to, _ = self._release_at(cluster, service, ev.target_ts - 1)
        return ev.ts, reverted_to, "rollback"

    def _rollout(self, cluster: str, service: str, t: float) -> Rollout:
        started, release, kind = self._release_at(cluster, service, t)
        if started is None:
            return Rollout(None, release, None, None, kind)
        prev_started, prev, _ = self._release_at(cluster, service, started - 1)
        return Rollout(started, release, prev_started, prev, kind)

    def image(self, service: str, tag: str) -> str:
        svc = self.world.services[service]
        if not svc.deploys:
            return svc.image
        return f"{self.world.registry}/{service}:{tag}"

    # -- scenarios ----------------------------------------------------------

    def _scenarios(self, d: date) -> tuple[Scenario, ...]:
        out: list[Scenario] = []
        rng = stream(self.cfg.seed, "scenarios", d.isoformat())
        world = self.world
        for kind in DAILY_RATES:
            clusters = (
                ["*"] if kind == "dependency_slowdown" else [c.name for c in world.clusters.values() if c.is_production]
            )
            for cluster in clusters:
                for _ in range(poisson(rng, self.cfg.rate(kind))):
                    start = self.local_ts(d, rng.uniform(7.0, 23.0))
                    out.append(self._scenario(kind, cluster, start, rng))
        out.sort(key=lambda s: s.start)
        return tuple(out)

    def _scenario(self, kind: str, cluster: str, start: float, rng) -> Scenario:
        world = self.world
        minutes = rng.uniform
        if kind == "node_pressure":
            node = node_name(cluster, "general", rng.randrange(world.clusters[cluster].nodes["general"]))
            end = start + minutes(30, 70) * 60
            return Scenario(
                kind,
                cluster,
                start,
                end,
                node=node,
                latency_mult=rng.uniform(1.5, 2.2),
                evict_at=start + minutes(10, 18) * 60,
                evict_share=rng.uniform(0.4, 0.7),
            )
        if kind == "planned_drain":
            node = node_name(cluster, "general", rng.randrange(world.clusters[cluster].nodes["general"]))
            return Scenario(
                kind, cluster, start, start + minutes(20, 40) * 60, node=node, evict_at=start, evict_share=1.0
            )
        if kind == "dependency_slowdown":
            ext = rng.choice(sorted((e for e in world.externals.values() if e.status_on_error), key=lambda e: e.name))
            return Scenario(
                kind,
                cluster,
                start,
                start + minutes(25, 80) * 60,
                external=ext.name,
                latency_mult=rng.uniform(3, 7),
                timeout_prob=rng.uniform(0.08, 0.25),
                timeout_ms=5000,
            )
        if kind == "retry_storm":
            edges = sorted(
                {
                    (svc.name, call.to)
                    for svc in world.services.values()
                    if svc.name != "gateway"
                    for route in svc.routes.values()
                    for call in route.calls
                    if not call.external
                }
            )
            caller, callee = rng.choice(edges)
            return Scenario(
                kind,
                cluster,
                start,
                start + minutes(15, 40) * 60,
                service=caller,
                callee=callee,
                error_add=rng.uniform(0.25, 0.4),
                retries=3,
            )
        if kind == "heavy_caller":
            gets = [r for r in world.entries if r.method == "GET"]
            route = rng.choices(gets, weights=[r.entry for r in gets])[0]
            user = f"user-{short_id(self.cfg.seed, 'heavy', start, length=8)}"
            return Scenario(
                kind,
                cluster,
                start,
                start + minutes(30, 75) * 60,
                service=route.service,
                route=route.name,
                user=user,
                extra_rps=rng.uniform(2, 5),
            )
        if kind == "flag_flip":
            routes = [
                r
                for svc in world.services.values()
                if svc.name != "gateway"
                for r in svc.routes.values()
                if r.kind == "server"
            ]
            route = rng.choice(routes)
            flag = f"{route.service}-{rng.choice(FLAG_WORDS)}"
            return Scenario(
                kind,
                cluster,
                start,
                start + minutes(20, 60) * 60,
                service=route.service,
                route=route.name,
                flag=flag,
                error_add=rng.uniform(0.08, 0.2),
            )
        if kind == "config_change":
            service = rng.choice(sorted(s.name for s in world.services.values() if s.routes))
            return Scenario(kind, cluster, start, start, service=service, summary=rng.choice(CONFIG_CHANGES))
        raise ValueError(f"unknown scenario kind {kind}")

    def active(self, cluster: str, t: float) -> list[Scenario]:
        """Scenarios running on a cluster at t (instant ones never are)."""
        d = self.local_date(t)
        out = []
        for day in (d - timedelta(days=1), d):
            for s in self.scenarios(day):
                if s.cluster in ("*", cluster) and s.start <= t < s.end:
                    out.append(s)
        return out

    def between(self, cluster: str, t0: float, t1: float) -> list[Scenario]:
        """Scenarios on a cluster that start in [t0, t1)."""
        out = []
        d = self.local_date(t0)
        while self.local_ts(d, 0) < t1:
            out.extend(s for s in self.scenarios(d) if s.cluster in ("*", cluster) and t0 <= s.start < t1)
            d += timedelta(days=1)
        return out

    def node_events(self, cluster: str, t0: float, t1: float) -> list[Scenario]:
        """Pressure and drain scenarios whose eviction falls in [t0, t1], oldest first."""
        out = []
        d = self.local_date(t0) - timedelta(days=1)
        last = self.local_date(t1)
        while d <= last:
            out.extend(
                s
                for s in self.scenarios(d)
                if s.cluster == cluster and s.kind in ("node_pressure", "planned_drain") and t0 <= s.evict_at <= t1
            )
            d += timedelta(days=1)
        return sorted(out, key=lambda s: s.evict_at)
