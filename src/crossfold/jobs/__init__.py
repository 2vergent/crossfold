"""Derive jobs: build Crossfold's derived tables from the raw contract tables."""

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE


class Watermarks:
    """Per (job, scope) progress markers stored in job_state."""

    def __init__(self, client: Client, db: str = DATABASE):
        self.client = client
        self.db = db

    def get(self, job: str, scope: str) -> int | None:
        rows = self.client.query(
            f"SELECT toUInt32(argMax(watermark, updated_at)) FROM {self.db}.job_state "
            "WHERE job = {j:String} AND scope = {s:String} HAVING count() > 0",
            parameters={"j": job, "s": scope},
        ).result_rows
        return int(rows[0][0]) if rows else None

    def set(self, job: str, scope: str, ts: int) -> None:
        self.client.insert(f"{self.db}.job_state", [[job, scope, ts]], column_names=["job", "scope", "watermark"])


def data_bounds(client: Client, cluster: str, raw_db: str = DATABASE) -> tuple[int, int] | None:
    """First and last second of raw data for a cluster, from the minute marker table."""
    rows = client.query(
        f"SELECT toUInt32(min(ts)), toUInt32(max(ts)) FROM {raw_db}.node_sample "
        "WHERE cluster = {c:String} HAVING count() > 0",
        parameters={"c": cluster},
    ).result_rows
    return (int(rows[0][0]), int(rows[0][1])) if rows else None


def clusters(client: Client, raw_db: str = DATABASE) -> list[str]:
    rows = client.query(f"SELECT DISTINCT cluster FROM {raw_db}.node_sample ORDER BY cluster").result_rows
    return [r[0] for r in rows]
