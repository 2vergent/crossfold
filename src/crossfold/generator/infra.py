"""Infrastructure facts for one minute: samples, metadata, workload state and Kubernetes events."""

import math
import uuid
from collections import defaultdict
from datetime import UTC, datetime

from crossfold.generator.plan import Planner
from crossfold.generator.rand import short_id, stable_hash, stream
from crossfold.generator.topology import POD_EPOCH, Pod, Topology
from crossfold.generator.traffic import MinuteTraffic
from crossfold.generator.world import World

PRESSURE_PCT = 92  # node memory share that sets the MemoryPressure condition
PRESSURE_RAMP_S = 300
PODS_ALLOCATABLE = 110

NODE_SAMPLE_COLUMNS = ("ts", "cluster", "node", "cpu_m", "cpu_pct", "mem_mi", "mem_pct")
POD_SAMPLE_COLUMNS = ("ts", "cluster", "namespace", "pod", "node", "cpu_m", "mem_mi", "restarts")
POD_META_COLUMNS = (
    "ts",
    "cluster",
    "namespace",
    "pod",
    "workload",
    "owner_kind",
    "owner_name",
    "node",
    "image",
    "phase",
    "created_at",
    "req_cpu_m",
    "req_mem_mi",
    "lim_cpu_m",
    "lim_mem_mi",
    "containers",
    "ready_containers",
    "last_restart_reason",
    "last_restart_at",
)
NODE_META_COLUMNS = (
    "ts",
    "cluster",
    "node",
    "pool",
    "instance_type",
    "ready",
    "mem_pressure",
    "disk_pressure",
    "pid_pressure",
    "cpu_alloc_m",
    "mem_alloc_mi",
    "pods_alloc",
    "kubelet_version",
    "created_at",
)
WORKLOAD_COLUMNS = (
    "ts",
    "cluster",
    "namespace",
    "kind",
    "name",
    "replicas_desired",
    "replicas_ready",
    "replicas_available",
    "replicas_updated",
    "generation",
    "observed_generation",
)
EVENT_COLUMNS = (
    "uid",
    "ts",
    "cluster",
    "first_ts",
    "last_ts",
    "namespace",
    "involved_kind",
    "involved_name",
    "reason",
    "type",
    "message",
    "count",
)
CHANGE_COLUMNS = ("ts", "cluster", "kind", "target", "summary", "ref", "author", "source")

AUTHORS = ("amara.okafor", "joel.berg", "li.wei", "priya.nair", "sam.ortiz", "tomas.novak")
KUBELET = "v1.30.4"


def utc(t: float) -> datetime:
    return datetime.fromtimestamp(t, UTC)


class MinuteInfra:
    """Builds infrastructure rows for one minute from the topology and the minute's traffic."""

    def __init__(
        self, world: World, planner: Planner, topo: Topology, cluster: str, minute: int, traffic: MinuteTraffic
    ):
        self.world = world
        self.planner = planner
        self.topo = topo
        self.cluster = cluster
        self.minute = minute
        self.traffic = traffic
        self.rng = stream(planner.cfg.seed, "infra", cluster, minute)
        self.rows: dict[str, list[tuple]] = defaultdict(list)

    def build(self) -> dict[str, list[tuple]]:
        m = self.minute
        for ts in (m, m + 30):
            self.samples(ts)
        pods = self.topo.cluster_pods(self.cluster, m)
        self.pod_meta(pods)
        self.node_meta()
        self.workloads(pods)
        self.events()
        self.changes()
        return self.rows

    # -- usage --------------------------------------------------------------

    def pod_usage(self, pod: Pod, ts: float) -> tuple[int, int]:
        svc = self.world.services[pod.service]
        u, res = svc.usage, svc.resources
        if svc.kind == "StatefulSet":
            replicas = svc.replicas_in(self.world.clusters[self.cluster])
            rps = self.traffic.backing_calls[pod.service] / 60 / replicas
        else:
            rps = self.traffic.requests_by_pod[pod.name] / 60
        rps *= self.traffic.weight
        rng = self.rng
        if not pod.ready:
            cpu = u["base_cpu_m"] * rng.uniform(0.5, 2.5)
        else:
            cpu = u["base_cpu_m"] * rng.uniform(0.85, 1.15) + u["cpu_m_per_rps"] * rps * rng.uniform(0.85, 1.15)
        cpu = min(cpu, res["lim_cpu_m"])

        base = u["base_mem_mi"]
        phase = stable_hash(pod.name) % 1000 / 1000
        age_h = max(0.0, ts - pod.container_started_at) / 3600
        mem = base * (1 + 0.03 * math.sin(2 * math.pi * (ts / 86400 + phase)))
        mem += min(0.12 * base, 0.6 * age_h) + 0.6 * rps + rng.gauss(0, base * 0.005)
        defect = pod.release.defect
        if defect and defect.kind == "memory_leak":
            grown = max(0.0, ts - pod.container_started_at) / (defect.leak_minutes * 60)
            mem += (res["lim_mem_mi"] - base) * min(1.0, grown)
        return max(1, round(cpu)), max(1, round(min(mem, res["lim_mem_mi"])))

    def samples(self, ts: float) -> None:
        pods = self.topo.cluster_pods(self.cluster, ts)
        node_cpu: dict[str, float] = defaultdict(float)
        node_mem: dict[str, float] = defaultdict(float)
        for pod in pods:
            cpu, mem = self.pod_usage(pod, ts)
            node_cpu[pod.node] += cpu
            node_mem[pod.node] += mem
            self.rows["pod_sample"].append(
                (utc(ts), self.cluster, pod.namespace, pod.name, pod.node, cpu, mem, pod.restarts)
            )
        pressure = {s.node: s for s in self.planner.active(self.cluster, ts) if s.kind == "node_pressure"}
        for node in self.topo.nodes(self.cluster):
            pool = self.world.pools[node.pool]
            cpu = pool.system_cpu_m * self.rng.uniform(0.9, 1.1) + node_cpu[node.name]
            mem = pool.system_mem_mi * self.rng.uniform(0.98, 1.02) + node_mem[node.name]
            s = pressure.get(node.name)
            if s is not None:
                ramp = min(1.0, (ts - s.start) / PRESSURE_RAMP_S)
                target = pool.mem_mi * self.rng.uniform(0.94, 0.97)
                mem += max(0.0, target - mem) * ramp
                cpu += pool.cpu_m * 0.25 * ramp
            cpu, mem = min(cpu, pool.cpu_m), min(mem, pool.mem_mi)
            self.rows["node_sample"].append(
                (
                    utc(ts),
                    self.cluster,
                    node.name,
                    round(cpu),
                    min(100, round(100 * cpu / pool.cpu_m)),
                    round(mem),
                    min(100, round(100 * mem / pool.mem_mi)),
                )
            )

    # -- metadata -----------------------------------------------------------

    def pod_meta(self, pods: list[Pod]) -> None:
        for pod in pods:
            res = self.world.services[pod.service].resources
            self.rows["pod_meta"].append(
                (
                    utc(self.minute),
                    self.cluster,
                    pod.namespace,
                    pod.name,
                    pod.service,
                    pod.owner_kind,
                    pod.owner_name,
                    pod.node,
                    pod.image,
                    "Running",
                    utc(pod.created_at),
                    res["req_cpu_m"],
                    res["req_mem_mi"],
                    res["lim_cpu_m"],
                    res["lim_mem_mi"],
                    1,
                    int(pod.ready),
                    pod.last_restart_reason,
                    utc(pod.last_restart_at) if pod.last_restart_at else None,
                )
            )

    def node_meta(self) -> None:
        latest = {row[2]: row for row in self.rows["node_sample"]}
        for node in self.topo.nodes(self.cluster):
            pool = self.world.pools[node.pool]
            sample = latest[node.name]
            self.rows["node_meta"].append(
                (
                    utc(self.minute),
                    self.cluster,
                    node.name,
                    node.pool,
                    pool.instance_type,
                    1,
                    int(sample[6] >= PRESSURE_PCT),
                    0,
                    0,
                    pool.cpu_m - pool.system_cpu_m,
                    pool.mem_mi - pool.system_mem_mi,
                    PODS_ALLOCATABLE,
                    KUBELET,
                    utc(node.created_at),
                )
            )

    def workloads(self, pods: list[Pod]) -> None:
        by_service: dict[str, list[Pod]] = defaultdict(list)
        for pod in pods:
            by_service[pod.service].append(pod)
        cluster = self.world.clusters[self.cluster]
        for name, svc in sorted(self.world.services.items()):
            ro = self.planner.rollout(self.cluster, name, self.minute)
            current = [p for p in by_service[name] if p.release.tag == ro.release.tag]
            ready = sum(p.ready for p in by_service[name])
            generation = int(((ro.started_at or POD_EPOCH) - POD_EPOCH) // 60) + 1
            self.rows["workload_state"].append(
                (
                    utc(self.minute),
                    self.cluster,
                    svc.namespace,
                    "StatefulSet" if svc.kind == "StatefulSet" else "Deployment",
                    name,
                    svc.replicas_in(cluster),
                    ready,
                    ready,
                    len(current),
                    generation,
                    generation,
                )
            )

    # -- events -------------------------------------------------------------

    def event(self, at: float, namespace: str, kind: str, name: str, reason: str, type_: str, message: str) -> None:
        uid = str(
            uuid.UUID(
                int=(stable_hash(self.cluster, kind, name, reason, at) << 64) | stable_hash(name, reason, at, "uid")
            )
        )
        self.rows["k8s_event"].append(
            (uid, utc(at), self.cluster, utc(at), utc(at), namespace, kind, name, reason, type_, message, 1)
        )

    def events(self) -> None:
        m, end = self.minute, self.minute + 60
        before = {p.name: p for p in self.topo.cluster_pods(self.cluster, m - 1)}
        after = {p.name: p for p in self.topo.cluster_pods(self.cluster, end - 1)}
        evictions = {s.node: s for s in self.planner.node_events(self.cluster, m - 60, end)}

        for name, pod in after.items():
            if m <= pod.created_at < end:
                self.event(
                    pod.created_at,
                    pod.namespace,
                    "Pod",
                    name,
                    "Scheduled",
                    "Normal",
                    f"Successfully assigned {pod.namespace}/{name} to {pod.node}",
                )
                self.event(
                    pod.created_at + 4,
                    pod.namespace,
                    "Pod",
                    name,
                    "Started",
                    "Normal",
                    f"Started container {pod.service}",
                )
            if pod.last_restart_at and m <= pod.last_restart_at < end:
                res = self.world.services[pod.service].resources
                if pod.last_restart_reason == "OOMKilled":
                    self.event(
                        pod.last_restart_at,
                        pod.namespace,
                        "Pod",
                        name,
                        "OOMKilled",
                        "Warning",
                        f"Container {pod.service} exceeded its memory limit ({res['lim_mem_mi']}Mi)",
                    )
                else:
                    self.event(
                        pod.last_restart_at - 20,
                        pod.namespace,
                        "Pod",
                        name,
                        "Unhealthy",
                        "Warning",
                        "Liveness probe failed: HTTP probe failed with statuscode: 503",
                    )
                if pod.restarts >= 3:
                    self.event(
                        pod.last_restart_at + 5,
                        pod.namespace,
                        "Pod",
                        name,
                        "BackOff",
                        "Warning",
                        "Back-off restarting failed container",
                    )

        for name, pod in before.items():
            if name in after:
                continue
            s = evictions.get(pod.node)
            if s is not None and m - 60 <= s.evict_at < end:
                self.event(
                    min(max(s.evict_at, m), end - 1),
                    pod.namespace,
                    "Pod",
                    name,
                    "Evicted",
                    "Warning",
                    "The node was low on resource: memory." if s.kind == "node_pressure" else "Evicted by node drain",
                )
            else:
                self.event(m + 30, pod.namespace, "Pod", name, "Killing", "Normal", f"Stopping container {pod.service}")

        cluster = self.world.clusters[self.cluster]
        for name, svc in sorted(self.world.services.items()):
            ro = self.planner.rollout(self.cluster, name, end - 1)
            if svc.deploys and ro.started_at is not None and m <= ro.started_at < end:
                verb = "Rolled back" if ro.kind == "rollback" else "Scaled up"
                self.event(
                    ro.started_at,
                    svc.namespace,
                    "Deployment",
                    name,
                    "ScalingReplicaSet",
                    "Normal",
                    f"{verb} replica set {name}-{short_id(name, ro.release.tag, length=9)} "
                    f"to {svc.replicas_in(cluster)}",
                )

        for s in self.planner.between(self.cluster, m, end):
            if s.kind == "node_pressure":
                self.event(
                    s.start + 60, "", "Node", s.node, "EvictionThresholdMet", "Warning", "Attempting to reclaim memory"
                )
            elif s.kind == "planned_drain":
                self.event(
                    s.start,
                    "",
                    "Node",
                    s.node,
                    "NodeNotSchedulable",
                    "Normal",
                    f"Node {s.node} status is now: NodeNotSchedulable",
                )
        for s in self.planner.active(self.cluster, m - 60):
            if s.kind == "planned_drain" and m <= s.end < end:
                self.event(
                    s.end,
                    "",
                    "Node",
                    s.node,
                    "NodeSchedulable",
                    "Normal",
                    f"Node {s.node} status is now: NodeSchedulable",
                )

    def changes(self) -> None:
        m, end = self.minute, self.minute + 60
        for s in self.planner.between(self.cluster, m, end):
            author = AUTHORS[stable_hash(s.start) % len(AUTHORS)]
            if s.kind == "flag_flip":
                self.rows["change_event"].append(
                    (
                        utc(s.start),
                        self.cluster,
                        "flag",
                        s.service,
                        f"Enable feature flag {s.flag}",
                        "",
                        author,
                        "flags",
                    )
                )
            elif s.kind == "config_change":
                self.rows["change_event"].append(
                    (utc(s.start), self.cluster, "config", s.service, s.summary, "", author, "config")
                )
        for s in self.planner.active(self.cluster, m - 60):
            if s.kind == "flag_flip" and m <= s.end < end:
                author = AUTHORS[stable_hash(s.start) % len(AUTHORS)]
                self.rows["change_event"].append(
                    (utc(s.end), self.cluster, "flag", s.service, f"Disable feature flag {s.flag}", "", author, "flags")
                )
