"""Load and validate a world file describing the simulated platform."""

import math
from dataclasses import dataclass, field
from importlib import resources
from pathlib import Path
from zoneinfo import ZoneInfo

import yaml

DEFAULT_WORLD = "harbor-market"
Z95 = 1.6449


@dataclass(frozen=True, slots=True)
class Latency:
    p50: float
    p95: float

    @property
    def mu(self) -> float:
        return math.log(self.p50)

    @property
    def sigma(self) -> float:
        return max(0.01, (math.log(self.p95) - math.log(self.p50)) / Z95)


@dataclass(frozen=True, slots=True)
class Call:
    to: str
    route: str
    p: float
    count: int
    parallel: bool
    optional: bool
    external: bool


@dataclass(frozen=True, slots=True)
class Route:
    service: str
    name: str
    method: str
    entry: float
    kind: str
    feature: str
    latency: Latency
    error_rate: float
    client_error_rate: float
    client_status: int
    errors: tuple[str, ...]
    calls: tuple[Call, ...]
    call_groups: tuple[tuple[Call, ...], ...]


@dataclass(frozen=True, slots=True)
class External:
    name: str
    host: str
    operation: str
    method: str
    latency: Latency
    error_rate: float
    status_on_error: int
    backed_by: str


@dataclass(frozen=True, slots=True)
class NodePool:
    name: str
    instance_type: str
    cpu_m: int
    mem_mi: int
    system_cpu_m: int
    system_mem_mi: int


@dataclass(frozen=True, slots=True)
class Cluster:
    name: str
    environment: str
    traffic_share: float
    replica_scale: float
    nodes: dict[str, int]

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


@dataclass(frozen=True, slots=True)
class Service:
    name: str
    namespace: str
    kind: str
    pool: str
    replicas: int
    resources: dict[str, int]
    usage: dict[str, float]
    routes: dict[str, Route]
    deploys: bool
    image: str

    def replicas_in(self, cluster: Cluster) -> int:
        return max(1, round(self.replicas * cluster.replica_scale))

    @property
    def dns(self) -> str:
        return f"{self.name}.{self.namespace}.svc"


@dataclass(frozen=True, slots=True)
class World:
    name: str
    tz: ZoneInfo
    registry: str
    peak_rps: float
    daily_profile: tuple[float, ...]
    weekly_profile: tuple[float, ...]
    clusters: dict[str, Cluster]
    pools: dict[str, NodePool]
    services: dict[str, Service]
    externals: dict[str, External]
    entries: tuple[Route, ...] = field(default=())

    def route(self, service: str, name: str) -> Route:
        return self.services[service].routes[name]


def _method(name: str) -> str:
    head = name.split(" ", 1)[0]
    return head if head.isupper() and " " in name else ""


def _latency(raw: dict) -> Latency:
    lat = Latency(float(raw["p50"]), float(raw["p95"]))
    if not 0 < lat.p50 <= lat.p95:
        raise ValueError(f"latency needs 0 < p50 <= p95, got {raw}")
    return lat


def _groups(calls: tuple[Call, ...]) -> tuple[tuple[Call, ...], ...]:
    """Group consecutive parallel calls; every sequential call is its own group."""
    groups: list[list[Call]] = []
    for call in calls:
        if call.parallel and groups and groups[-1][0].parallel:
            groups[-1].append(call)
        else:
            groups.append([call])
    return tuple(tuple(g) for g in groups)


def parse_world(doc: dict) -> World:
    """Build a World from a parsed world document, validating every cross-reference."""
    defaults = doc.get("defaults", {})
    externals = {
        name: External(
            name=name,
            host=raw["host"],
            operation=raw["operation"],
            method=_method(raw["operation"]),
            latency=_latency(raw["latency_ms"]),
            error_rate=float(raw.get("error_rate", 0)),
            status_on_error=int(raw.get("status_on_error", 0)),
            backed_by=raw.get("backed_by", ""),
        )
        for name, raw in doc.get("externals", {}).items()
    }
    services: dict[str, Service] = {}
    for sname, raw in doc["services"].items():
        routes = {}
        for rname, rraw in (raw.get("routes") or {}).items():
            calls = tuple(
                Call(
                    to=c["to"],
                    route=c.get("route", ""),
                    p=float(c.get("p", 1.0)),
                    count=int(c.get("count", 1)),
                    parallel=bool(c.get("parallel", False)),
                    optional=bool(c.get("optional", False)),
                    external=c["to"] in externals,
                )
                for c in rraw.get("calls", [])
            )
            routes[rname] = Route(
                service=sname,
                name=rname,
                method=_method(rname),
                entry=float(rraw.get("entry", 0)),
                kind=rraw.get("kind", "server"),
                feature=rraw.get("feature", ""),
                latency=_latency(rraw["latency_ms"]),
                error_rate=float(rraw.get("error_rate", defaults.get("error_rate", 0.001))),
                client_error_rate=float(rraw.get("client_error_rate", 0)),
                client_status=int(rraw.get("client_status", 400)),
                errors=tuple(rraw.get("errors", [])),
                calls=calls,
                call_groups=_groups(calls),
            )
        services[sname] = Service(
            name=sname,
            namespace=raw["namespace"],
            kind=raw.get("kind", "Deployment"),
            pool=raw.get("pool", "general"),
            replicas=int(raw["replicas"]),
            resources={**defaults.get("resources", {}), **raw.get("resources", {})},
            usage={**defaults.get("usage", {}), **raw.get("usage", {})},
            routes=routes,
            deploys=bool(raw.get("deploys", True)),
            image=raw.get("image", ""),
        )

    pools = {name: NodePool(name=name, **{k: v for k, v in raw.items()}) for name, raw in doc["node_pools"].items()}
    clusters = {
        name: Cluster(
            name=name,
            environment=raw["environment"],
            traffic_share=float(raw["traffic_share"]),
            replica_scale=float(raw["replica_scale"]),
            nodes=dict(raw["nodes"]),
        )
        for name, raw in doc["clusters"].items()
    }
    traffic = doc["traffic"]
    world = World(
        name=doc["name"],
        tz=ZoneInfo(doc["timezone"]),
        registry=doc["image_registry"],
        peak_rps=float(traffic["peak_rps"]),
        daily_profile=tuple(float(x) for x in traffic["daily_profile"]),
        weekly_profile=tuple(float(x) for x in traffic["weekly_profile"]),
        clusters=clusters,
        pools=pools,
        services=services,
        externals=externals,
        entries=tuple(r for s in services.values() for r in s.routes.values() if r.entry > 0),
    )
    _validate(world)
    return world


def _validate(world: World) -> None:
    if len(world.daily_profile) != 24 or len(world.weekly_profile) != 7:
        raise ValueError("daily_profile needs 24 values and weekly_profile 7")
    if not world.entries:
        raise ValueError("world has no entry routes")
    for cluster in world.clusters.values():
        for pool in cluster.nodes:
            if pool not in world.pools:
                raise ValueError(f"cluster {cluster.name} uses unknown node pool {pool}")
    for svc in world.services.values():
        if svc.pool not in world.pools:
            raise ValueError(f"service {svc.name} uses unknown node pool {svc.pool}")
        if not svc.deploys and not svc.image:
            raise ValueError(f"service {svc.name} does not deploy, so it needs a fixed image")
        for route in svc.routes.values():
            for call in route.calls:
                if call.external:
                    continue
                target = world.services.get(call.to)
                if target is None:
                    raise ValueError(f"{svc.name} {route.name} calls unknown target {call.to}")
                if call.route not in target.routes:
                    raise ValueError(f"{svc.name} {route.name} calls unknown route {call.to} {call.route}")
    for ext in world.externals.values():
        if ext.backed_by and ext.backed_by not in world.services:
            raise ValueError(f"external {ext.name} is backed by unknown service {ext.backed_by}")


def load_world(path: str | Path | None = None) -> World:
    """Load a world file by path, or the bundled default world."""
    if path is None:
        text = resources.files("crossfold.generator").joinpath(f"worlds/{DEFAULT_WORLD}.yaml").read_text("utf-8")
    else:
        text = Path(path).read_text("utf-8")
    return parse_world(yaml.safe_load(text))
