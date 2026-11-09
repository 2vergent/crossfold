"""Pods and nodes at any moment, derived from rollouts, evictions and memory leaks."""

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache

from crossfold.generator.plan import Planner, Release, node_name
from crossfold.generator.rand import short_id, stable_hash
from crossfold.generator.world import Service, World

STEP_S = 45  # gap between replacing consecutive replicas in a rollout
READY_S = 25  # time from pod start to ready
RESTART_DOWN_S = 40  # unready time after a container restart
HICCUP_PER_DAY = 0.012  # chance a pod restarts once on a given day for no scenario reason
EVENT_SCAN_S = 45 * 86400  # how far back evictions are replayed for long-lived pods
POD_EPOCH = datetime(2026, 1, 5, tzinfo=UTC).timestamp()
DAY_S = 86400


@dataclass(frozen=True, slots=True)
class Node:
    name: str
    pool: str
    created_at: float


@dataclass(frozen=True, slots=True)
class Pod:
    name: str
    service: str
    namespace: str
    owner_kind: str
    owner_name: str
    node: str
    release: Release
    image: str
    created_at: float
    container_started_at: float
    ready: bool
    restarts: int
    last_restart_at: float | None
    last_restart_reason: str


class Topology:
    """Answers which pods run where at a given second."""

    def __init__(self, world: World, planner: Planner):
        self.world = world
        self.planner = planner
        self.seed = planner.cfg.seed
        self.pods = lru_cache(maxsize=16384)(self._pods)

    @lru_cache(maxsize=64)  # noqa: B019 - one Topology per process
    def nodes(self, cluster: str) -> tuple[Node, ...]:
        c = self.world.clusters[cluster]
        return tuple(
            Node(node_name(cluster, pool, i), pool, POD_EPOCH - 30 * DAY_S)
            for pool, count in sorted(c.nodes.items())
            for i in range(count)
        )

    def cluster_pods(self, cluster: str, t: float) -> list[Pod]:
        return [p for name in sorted(self.world.services) for p in self.pods(cluster, name, t)]

    def _unschedulable(self, cluster: str, t: float) -> set[str]:
        return {s.node for s in self.planner.active(cluster, t) if s.kind in ("node_pressure", "planned_drain")}

    def place(self, cluster: str, pool: str, pod_name: str, at: float) -> str:
        blocked = self._unschedulable(cluster, at)
        names = [n.name for n in self.nodes(cluster) if n.pool == pool]
        eligible = [n for n in names if n not in blocked] or names
        return eligible[stable_hash(pod_name) % len(eligible)]

    def _pods(self, cluster: str, service: str, t: float) -> tuple[Pod, ...]:
        svc = self.world.services[service]
        ro = self.planner.rollout(cluster, service, t)
        out: list[Pod] = []
        for slot in range(svc.replicas_in(self.world.clusters[cluster])):
            if ro.started_at is None:
                out.append(self._materialize(cluster, svc, ro.release, slot, POD_EPOCH, t))
                continue
            switch = ro.started_at + slot * STEP_S
            prev_created = POD_EPOCH if ro.previous_started_at is None else ro.previous_started_at + slot * STEP_S
            if t >= switch:
                out.append(self._materialize(cluster, svc, ro.release, slot, switch, t))
                if t < switch + READY_S and ro.previous is not None:
                    out.append(self._materialize(cluster, svc, ro.previous, slot, prev_created, t))
            elif ro.previous is not None:
                out.append(self._materialize(cluster, svc, ro.previous, slot, prev_created, t))
        return tuple(out)

    def _materialize(self, cluster: str, svc: Service, release: Release, slot: int, created: float, t: float) -> Pod:
        """Resolve one replica's identity, node and restart history at t."""
        sts = svc.kind == "StatefulSet"
        owner = svc.name if sts else f"{svc.name}-{short_id(svc.name, release.tag, length=9)}"
        gen = 0

        def name_for(g: int) -> str:
            return f"{svc.name}-{slot}" if sts else f"{owner}-{short_id(cluster, svc.name, release.tag, slot, g)}"

        name = name_for(gen)
        node = self.place(cluster, svc.pool, name, created)
        for ev in self.planner.node_events(cluster, max(created, t - EVENT_SCAN_S), t):
            if ev.node != node or ev.evict_at < created:
                continue
            if (stable_hash(name, ev.start) % 1000) / 1000 >= ev.evict_share:
                continue
            gen += 1
            created = ev.evict_at + 10
            name = name_for(gen)
            node = self.place(cluster, svc.pool, name, created)

        restarts, last_at, reason, started, down = self._restarts(name, release, created, t)
        ready = t >= created + READY_S and not down
        return Pod(
            name=name,
            service=svc.name,
            namespace=svc.namespace,
            owner_kind="StatefulSet" if sts else "ReplicaSet",
            owner_name=owner,
            node=node,
            release=release,
            image=self.planner.image(svc.name, release.tag),
            created_at=created,
            container_started_at=started,
            ready=ready,
            restarts=restarts,
            last_restart_at=last_at,
            last_restart_reason=reason,
        )

    def _restarts(
        self, name: str, release: Release, created: float, t: float
    ) -> tuple[int, float | None, str, float, bool]:
        """Count OOM kills from a leaking release plus random daily hiccups up to t."""
        restarts, last_at, reason, started, down = 0, None, "", created, False
        defect = release.defect
        if defect and defect.kind == "memory_leak" and t > created:
            period = defect.leak_minutes * 60
            cycle = period + RESTART_DOWN_S
            age = t - created
            if age >= period:
                restarts = math.floor((age - period) / cycle) + 1
                last_at = created + (restarts - 1) * cycle + period
                reason = "OOMKilled"
            started = created + math.floor(age / cycle) * cycle
            down = age % cycle >= period

        for day in range(int(created // DAY_S), int(t // DAY_S) + 1):
            at = self._hiccup(name, day)
            if at is not None and created + READY_S < at <= t:
                restarts += 1
                if last_at is None or at > last_at:
                    last_at, reason = at, "Error"
                started = max(started, min(t, at + RESTART_DOWN_S))
                down = down or at <= t < at + RESTART_DOWN_S
        return restarts, last_at, reason, started, down

    @lru_cache(maxsize=262144)  # noqa: B019 - one Topology per process
    def _hiccup(self, name: str, day: int) -> float | None:
        """Time of the pod's unprovoked restart on a UTC day, if it has one."""
        h = stable_hash(self.seed, "hiccup", name, day)
        if (h & 0xFFFFFFFF) / 2**32 >= HICCUP_PER_DAY:
            return None
        return day * DAY_S + (h >> 32) / 2**32 * DAY_S
