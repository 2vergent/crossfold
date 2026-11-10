"""ClickHouse access and schema migrations."""

import os

import clickhouse_connect
from clickhouse_connect.driver.client import Client

DATABASE = "crossfold"


def connect(**kwargs) -> Client:
    """Open a ClickHouse HTTP client configured from CLICKHOUSE_* environment variables."""
    host = kwargs.pop("host", os.environ.get("CLICKHOUSE_HOST", "localhost"))
    port = int(kwargs.pop("port", os.environ.get("CLICKHOUSE_PORT", "8123")))
    username = kwargs.pop("username", os.environ.get("CLICKHOUSE_USER", "crossfold"))
    password = kwargs.pop("password", os.environ.get("CLICKHOUSE_PASSWORD", "crossfold"))
    settings = kwargs.pop("settings", None) or (kwargs if kwargs else None)
    return clickhouse_connect.get_client(
        host=host,
        port=port,
        username=username,
        password=password,
        settings=settings,
        compress=True,
    )
