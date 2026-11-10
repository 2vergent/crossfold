"""Worker process: keeps every derived table caught up with the raw data."""

import argparse
import logging
import sys
import time

from clickhouse_connect.driver.client import Client

from crossfold.db.migrate import wait_for_clickhouse
from crossfold.jobs import Watermarks, clusters, data_bounds
from crossfold.jobs.delivery import run_deploys, run_release_rollups
from crossfold.jobs.incidents import run_incidents
from crossfold.jobs.product_map import run_feature_rollups
from crossfold.jobs.rollups import run_rollups

log = logging.getLogger("crossfold.worker")

SETTLE_S = 120  # raw data younger than this may still be arriving
ROLLUP_CHUNK_S = 6 * 3600
ROLLUP_TAIL_S = 300  # re-run this much before the watermark to pick up late rows
INCIDENT_CHUNK_S = 12 * 3600
INCIDENT_RECHECK_S = 12 * 3600  # incidents this recent are recomputed so their end and evidence stay current
POLL_S = 30


def _floor(ts: int, step: int) -> int:
    return ts // step * step


def catch_up(client: Client, now: int) -> dict[str, int]:
    """Advance rollups, then incidents, for every cluster; returns windows processed per job."""
    marks = Watermarks(client)
    done = {"rollups": 0, "incidents": 0}
    for cluster in clusters(client):
        bounds = data_bounds(client, cluster)
        if bounds is None:
            continue
        first, last = bounds
        end = _floor(min(now - SETTLE_S, last), 60)
        mark = marks.get("rollups", cluster)
        start = _floor(first, 300) if mark is None else max(_floor(first, 60), mark - ROLLUP_TAIL_S)
        for a in range(start, end, ROLLUP_CHUNK_S):
            b = min(a + ROLLUP_CHUNK_S, end)
            run_rollups(client, cluster, a, b)
            run_feature_rollups(client, cluster, a, b)
            run_release_rollups(client, cluster, a, b)
            marks.set("rollups", cluster, b)
            done["rollups"] += 1
            if end - a > ROLLUP_CHUNK_S:
                log.info("rollups %s caught up to %s", cluster, time.strftime("%Y-%m-%d %H:%M", time.gmtime(b)))

        ready = marks.get("rollups", cluster) or start
        mark = marks.get("incidents", cluster)
        start = _floor(first, 3600) if mark is None else max(_floor(first, 3600), mark - INCIDENT_RECHECK_S)
        for a in range(start, ready, INCIDENT_CHUNK_S):
            b = min(a + INCIDENT_CHUNK_S, ready)
            n = run_incidents(client, cluster, a, b, now)
            marks.set("incidents", cluster, b)
            done["incidents"] += 1
            if n and ready - a > INCIDENT_CHUNK_S:
                log.info(
                    "incidents %s: %d in window ending %s", cluster, n, time.strftime("%Y-%m-%d %H:%M", time.gmtime(b))
                )
        run_deploys(client, cluster, now)
    return done


def reset(client: Client) -> None:
    """Forget all progress so the next run rebuilds every derived table from the raw data."""
    client.command("TRUNCATE TABLE IF EXISTS crossfold.job_state")


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="crossfold-worker", description=__doc__)
    parser.add_argument(
        "command",
        choices=["run", "once", "rebuild"],
        help="run: loop forever; once: catch up and exit; rebuild: reset progress, then catch up",
    )
    args = parser.parse_args(argv)
    client = wait_for_clickhouse()
    if args.command == "rebuild":
        reset(client)
    while True:
        started = time.monotonic()
        try:
            done = catch_up(client, int(time.time()))
            log.debug("cycle %s in %.1f s", done, time.monotonic() - started)
        except Exception:
            log.exception("derive cycle failed")
            if args.command != "run":
                return 1
        if args.command != "run":
            return 0
        time.sleep(max(1.0, POLL_S - (time.monotonic() - started)))


if __name__ == "__main__":
    sys.exit(main())
