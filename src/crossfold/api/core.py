"""Shared API plumbing: the ClickHouse client per thread, and the time window every read is scoped to."""

import threading
import time
from dataclasses import dataclass
from functools import lru_cache

from clickhouse_connect.driver.client import Client
from fastapi import HTTPException, Query

from crossfold.db import DATABASE, connect

DB = DATABASE
STEPS = (60, 300, 900, 1800, 3600, 10800, 21600, 86400)
MAX_POINTS = 360
MAX_RANGE_S = 400 * 86400
QUANTILES = "quantilesTDigestWeightedMerge(0.5, 0.95, 0.99)"

_local = threading.local()


def client() -> Client:
    """One ClickHouse client per worker thread; the HTTP client is not safe to share across threads."""
    c = getattr(_local, "client", None)
    if c is None:
        # Column names win over SELECT aliases, so `sum(x) AS x` never leaks into WHERE or another aggregate.
        c = _local.client = connect(prefer_column_name_to_alias=1)
    return c


def rows(sql: str, **params) -> list[dict]:
    """Run a read and return rows as dicts; `{db}` in the SQL is the Crossfold database."""
    result = client().query(sql.replace("{db}", DB), parameters=params)
    return [dict(zip(result.column_names, r, strict=True)) for r in result.result_rows]


def one(sql: str, **params) -> dict:
    found = rows(sql, **params)
    return found[0] if found else {}


def num(x, digits: int = 3):
    """Round a float for JSON, mapping NaN and infinities to None."""
    if x is None:
        return None
    x = float(x)
    if x != x or x in (float("inf"), float("-inf")):
        return None
    return round(x, digits)


@lru_cache(maxsize=1)
def _clusters_cached(bucket: int) -> tuple[tuple[str, str], ...]:
    found = rows(
        "SELECT cluster, anyLast(environment) AS environment FROM {db}.txn_1m GROUP BY cluster ORDER BY cluster"
    )
    if not found:
        found = rows("SELECT DISTINCT cluster, '' AS environment FROM {db}.node_sample ORDER BY cluster")
    return tuple((r["cluster"], r["environment"]) for r in found)


def known_clusters() -> tuple[tuple[str, str], ...]:
    return _clusters_cached(int(time.time() // 60))


def default_cluster() -> str:
    clusters = known_clusters()
    if not clusters:
        raise HTTPException(503, "No data yet")
    production = [c for c, env in clusters if env == "production"]
    return (production or [clusters[0][0]])[0]


@dataclass(frozen=True)
class Window:
    """What a request looks at: one cluster, from start to at, bucketed by step for series."""

    cluster: str
    at: int
    start: int
    step: int
    travelling: bool

    @property
    def range(self) -> int:
        return self.at - self.start

    def params(self, **extra) -> dict:
        return {"c": self.cluster, "t0": self.start, "t1": self.at, "step": self.step, **extra}


def window(
    cluster: str | None = Query(None, description="Cluster name; defaults to the production cluster"),
    at: int | None = Query(None, description="Unix time to read the system as of; defaults to now"),
    range_s: int = Query(3600, alias="range", ge=300, le=MAX_RANGE_S, description="Seconds before `at` to cover"),
) -> Window:
    now = int(time.time())
    travelling = at is not None and at < now - 120
    end = min(at or now, now)
    if cluster is None:
        cluster = default_cluster()
    elif cluster not in {c for c, _ in known_clusters()}:
        raise HTTPException(404, f"Unknown cluster {cluster}")
    step = next((s for s in STEPS if range_s / s <= MAX_POINTS), STEPS[-1])
    end = end // 60 * 60
    return Window(cluster, end, end - range_s, step, travelling)


def latest_minute(w: Window) -> int:
    """Newest minute of derived traffic at or before the window end."""
    found = one(
        "SELECT toUInt32(max(m)) AS latest FROM {db}.txn_1m WHERE cluster = {c:String} "
        "AND m <= toDateTime({t1:UInt32}) AND m >= toDateTime({t1:UInt32}) - 3600",
        **w.params(),
    )
    return int(found.get("latest") or 0) or w.at - 180
