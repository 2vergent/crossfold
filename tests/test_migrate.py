from crossfold.db.migrate import SCHEMA_DIR, apply_retention, split_statements


def test_split_statements_drops_comments():
    sql = "-- header; with a semicolon\nCREATE TABLE a (x UInt8) ENGINE = Memory; -- trailing\n\nSELECT 1;\n"
    assert split_statements(sql) == ["CREATE TABLE a (x UInt8) ENGINE = Memory", "SELECT 1"]


def test_schema_files_parse():
    for path in SCHEMA_DIR.glob("*.sql"):
        statements = split_statements(path.read_text(encoding="utf-8"))
        assert statements and all("--" not in s for s in statements)


class FakeClient:
    def __init__(self, ttl_days: int):
        self.ttl_days = ttl_days
        self.commands: list[str] = []

    def command(self, sql, parameters=None):
        if sql.startswith("SELECT engine_full"):
            return f"ReplacingMergeTree ORDER BY x TTL ts + toIntervalDay({self.ttl_days}) SETTINGS a = 1"
        self.commands.append(sql)
        return None


def test_retention_only_alters_tables_that_differ():
    same = FakeClient(ttl_days=3)
    apply_retention(same, {"CROSSFOLD_TELEMETRY_RETENTION_DAYS": "3"})
    assert same.commands == []

    different = FakeClient(ttl_days=7)
    apply_retention(different, {"CROSSFOLD_TELEMETRY_RETENTION_DAYS": "3"})
    assert different.commands == [
        "ALTER TABLE crossfold.span MODIFY TTL toDateTime(ts) + INTERVAL 3 DAY",
        "ALTER TABLE crossfold.error_event MODIFY TTL toDateTime(ts) + INTERVAL 3 DAY",
    ]
