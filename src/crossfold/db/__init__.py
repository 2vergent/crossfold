"""ClickHouse access and schema migrations."""

import os

import clickhouse_connect
from clickhouse_connect.driver.client import Client

DATABASE = "crossfold"


def connect() -> Client:
    """Open a ClickHouse HTTP client configured from CLICKHOUSE_* environment variables."""
    return clickhouse_connect.get_client(
        host=os.environ.get("CLICKHOUSE_HOST", "localhost"),
        port=int(os.environ.get("CLICKHOUSE_PORT", "8123")),
        username=os.environ.get("CLICKHOUSE_USER", "default"),
        password=os.environ.get("CLICKHOUSE_PASSWORD", ""),
        compress=True,
    )
