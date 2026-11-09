"""Apply the schema files and per-deployment retention to ClickHouse."""

import hashlib
import logging
import os
import re
import sys
import time
from pathlib import Path

from clickhouse_connect.driver.client import Client

from crossfold.db import DATABASE, connect

log = logging.getLogger("crossfold.migrate")

SCHEMA_DIR = Path(__file__).with_name("schema")

# Environment variable -> {table: TTL time expression}; unset variables keep the schema default.
RETENTION_GROUPS: dict[str, dict[str, str]] = {
    "CROSSFOLD_TELEMETRY_RETENTION_DAYS": {
        "span": "toDateTime(ts)",
        "error_event": "toDateTime(ts)",
    },
    "CROSSFOLD_INFRA_RETENTION_DAYS": {
        "node_sample": "ts",
        "pod_sample": "ts",
        "pod_meta": "ts",
        "node_meta": "ts",
        "workload_state": "ts",
        "k8s_event": "last_ts",
    },
}

_TTL_DAYS = re.compile(r"TTL .*?toIntervalDay\((\d+)\)")


def split_statements(sql: str) -> list[str]:
    """Split a schema file into statements, dropping `--` comments."""
    lines = [line.split("--", 1)[0] for line in sql.splitlines()]
    return [stmt.strip() for stmt in "\n".join(lines).split(";") if stmt.strip()]


def apply_schema(client: Client) -> None:
    """Run every schema file in order; each statement is idempotent."""
    files = sorted(SCHEMA_DIR.glob("*.sql"))
    for path in files:
        sql = path.read_text(encoding="utf-8")
        for stmt in split_statements(sql):
            client.command(stmt)
        log.info("applied %s", path.name)
    client.command(
        f"CREATE TABLE IF NOT EXISTS {DATABASE}.schema_migration ("
        " file String, checksum String, applied_at DateTime DEFAULT now()"
        ") ENGINE = ReplacingMergeTree(applied_at) ORDER BY file"
    )
    client.insert(
        f"{DATABASE}.schema_migration",
        [[p.name, hashlib.sha256(p.read_bytes()).hexdigest()] for p in files],
        column_names=["file", "checksum"],
    )


def current_ttl_days(client: Client, table: str) -> int | None:
    """Return the table's row TTL in days, or None when it has no day-based TTL."""
    engine_full = client.command(
        "SELECT engine_full FROM system.tables WHERE database = {db:String} AND name = {t:String}",
        parameters={"db": DATABASE, "t": table},
    )
    match = _TTL_DAYS.search(str(engine_full))
    return int(match.group(1)) if match else None


def apply_retention(client: Client, env: dict[str, str]) -> None:
    """Set row TTLs from the retention variables, altering only tables whose TTL differs."""
    for var, tables in RETENTION_GROUPS.items():
        raw = env.get(var, "").strip()
        if not raw:
            continue
        days = int(raw)
        if days < 1:
            raise ValueError(f"{var} must be at least 1 day, got {days}")
        for table, expr in tables.items():
            if current_ttl_days(client, table) == days:
                continue
            client.command(f"ALTER TABLE {DATABASE}.{table} MODIFY TTL {expr} + INTERVAL {days} DAY")
            log.info("retention %s.%s -> %d days", DATABASE, table, days)


def wait_for_clickhouse(client_factory=connect, timeout_s: float = 90) -> Client:
    """Connect, retrying until ClickHouse answers or the timeout passes."""
    deadline = time.monotonic() + timeout_s
    while True:
        try:
            client = client_factory()
            client.command("SELECT 1")
            return client
        except Exception as exc:
            if time.monotonic() > deadline:
                raise
            log.info("waiting for ClickHouse: %s", exc)
            time.sleep(2)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    client = wait_for_clickhouse()
    apply_schema(client)
    apply_retention(client, dict(os.environ))
    log.info("schema is up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main())
