"""Assemble every raw table's rows for one cluster-minute, and write them to ClickHouse."""

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE
from crossfold.db.migrate import current_ttl_days
from crossfold.generator.config import GeneratorConfig
from crossfold.generator.infra import (
    CHANGE_COLUMNS,
    EVENT_COLUMNS,
    NODE_META_COLUMNS,
    NODE_SAMPLE_COLUMNS,
    POD_META_COLUMNS,
    POD_SAMPLE_COLUMNS,
    WORKLOAD_COLUMNS,
    MinuteInfra,
)
from crossfold.generator.plan import Planner
from crossfold.generator.topology import Topology
from crossfold.generator.traffic import ERROR_COLUMNS, SPAN_COLUMNS, MinuteTraffic
from crossfold.generator.world import World, load_world

COLUMNS = {
    "span": SPAN_COLUMNS,
    "error_event": ERROR_COLUMNS,
    "change_event": CHANGE_COLUMNS,
    "k8s_event": EVENT_COLUMNS,
    "workload_state": WORKLOAD_COLUMNS,
    "pod_meta": POD_META_COLUMNS,
    "node_meta": NODE_META_COLUMNS,
    "pod_sample": POD_SAMPLE_COLUMNS,
    "node_sample": NODE_SAMPLE_COLUMNS,
}
# node_sample goes last: its presence marks a minute as completely written.
WRITE_ORDER = tuple(COLUMNS)
MARKER_TABLE = "node_sample"

Rows = dict[str, list[tuple]]


class Engine:
    """Generates rows for any (cluster, minute) as a pure function of the config."""

    def __init__(self, cfg: GeneratorConfig, world: World | None = None):
        self.cfg = cfg
        self.world = world or load_world(cfg.world_path)
        self.planner = Planner(self.world, cfg)
        self.topo = Topology(self.world, self.planner)

    def minute(self, cluster: str, minute: int) -> Rows:
        if minute % 60:
            raise ValueError(f"minute must be aligned to 60 s, got {minute}")
        traffic = MinuteTraffic(
            self.world, self.planner, self.topo, cluster, minute, self.cfg.traffic_scale, self.cfg.noise
        ).run()
        rows = MinuteInfra(self.world, self.planner, self.topo, cluster, minute, traffic).build()
        rows["span"] = traffic.spans
        rows["error_event"] = traffic.errors
        return rows

    def minutes(self, cluster: str, minutes: list[int]) -> Rows:
        out: Rows = {table: [] for table in WRITE_ORDER}
        for m in minutes:
            for table, rows in self.minute(cluster, m).items():
                out[table].extend(rows)
        return out


class Sink:
    """Writes generated rows to the raw tables and reports which minutes exist."""

    def __init__(self, client: Client):
        self.client = client

    def write(self, rows: Rows) -> None:
        for table in WRITE_ORDER:
            batch = rows.get(table)
            if batch:
                self.client.insert(f"{DATABASE}.{table}", batch, column_names=list(COLUMNS[table]))

    def written_minutes(self, cluster: str, start: int, end: int) -> set[int]:
        """Minutes in [start, end) whose marker rows are present."""
        result = self.client.query(
            f"SELECT DISTINCT toUInt32(toStartOfMinute(ts)) FROM {DATABASE}.{MARKER_TABLE} "
            "WHERE cluster = {c:String} AND ts >= toDateTime({s:UInt32}) AND ts < toDateTime({e:UInt32})",
            parameters={"c": cluster, "s": start, "e": end},
        )
        return {int(row[0]) for row in result.result_rows}

    def ttl_days(self, table: str) -> int | None:
        return current_ttl_days(self.client, table)
