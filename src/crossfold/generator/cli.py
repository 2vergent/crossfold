"""Command line for the demo data generator."""

import argparse
import logging
import os
import signal
import sys
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime

from crossfold.db import connect
from crossfold.db.migrate import apply_retention, apply_schema, wait_for_clickhouse
from crossfold.generator.config import GeneratorConfig, config_from_env
from crossfold.generator.engine import MARKER_TABLE, Engine, Sink
from crossfold.generator.verify import verify

log = logging.getLogger("crossfold.generator")

CHUNK_MINUTES = 30
POLL_S = 10


# -- worker processes (one Engine and client per process) -----------------

_engine: Engine | None = None
_sink: Sink | None = None


def _init_worker(cfg: GeneratorConfig) -> None:
    global _engine, _sink
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    _engine = Engine(cfg)
    _sink = Sink(connect())


def _fill_chunk(cluster: str, minutes: list[int]) -> tuple[str, int, int]:
    rows = _engine.minutes(cluster, minutes)
    _sink.write(rows)
    return cluster, len(minutes), len(rows["span"])


# -- filling --------------------------------------------------------------


def chunks(minutes: list[int], size: int) -> list[list[int]]:
    """Split minutes into runs of at most size, newest run first."""
    ordered = sorted(minutes)
    runs = [ordered[i : i + size] for i in range(0, len(ordered), size)]
    return runs[::-1]


def missing_minutes(sink: Sink, cluster: str, start: int, end: int) -> list[int]:
    have = sink.written_minutes(cluster, start, end)
    return [m for m in range(start, end, 60) if m not in have]


def window_days(cfg: GeneratorConfig, sink: Sink) -> float:
    """Backfill window, clamped to the shortest raw retention so dropped days are never refilled."""
    ttls = [d for d in (sink.ttl_days("span"), sink.ttl_days(MARKER_TABLE)) if d]
    return min([cfg.backfill_days, *ttls])


def fill(cfg: GeneratorConfig, engine: Engine, sink: Sink, pool: ProcessPoolExecutor | None, now: float) -> int:
    """Generate every missing complete minute inside the window; returns minutes written."""
    end = int(now // 60) * 60  # minutes starting before this are complete
    start = int((now - window_days(cfg, sink) * 86400) // 60) * 60
    todo = {c: missing_minutes(sink, c, start, end) for c in engine.world.clusters}
    total = sum(len(v) for v in todo.values())
    if not total:
        return 0
    if pool is None or total <= CHUNK_MINUTES:
        for cluster, minutes in todo.items():
            for run in chunks(minutes, CHUNK_MINUTES):
                sink.write(engine.minutes(cluster, run))
        return total

    log.info("backfilling %d minutes across %d clusters", total, len(todo))
    # Newest chunks first across all clusters, so recent data appears everywhere within seconds.
    jobs = sorted(
        ((c, run) for c, minutes in todo.items() for run in chunks(minutes, CHUNK_MINUTES)),
        key=lambda job: job[1][0],
        reverse=True,
    )
    started, done, spans, next_report = time.monotonic(), 0, Counter(), total / 10
    for cluster, n, n_spans in pool.map(_fill_chunk, *zip(*jobs, strict=True)):
        done += n
        spans[cluster] += n_spans
        if done >= next_report:
            next_report += total / 10
            log.info("backfill %d/%d minutes (%.0f s)", done, total, time.monotonic() - started)
    log.info("backfill done: %d minutes, %s spans, %.0f s", total, dict(spans), time.monotonic() - started)
    return total


def run(cfg: GeneratorConfig, once: bool, migrate: bool) -> int:
    client = wait_for_clickhouse()
    if migrate:
        apply_schema(client)
        apply_retention(client, dict(os.environ))
    engine = Engine(cfg)
    sink = Sink(client)
    log.info(
        "world %s, seed %d, traffic x%.2f, window %.1f days, %d workers",
        engine.world.name,
        cfg.seed,
        cfg.traffic_scale,
        window_days(cfg, sink),
        cfg.workers,
    )
    with ProcessPoolExecutor(max_workers=cfg.workers, initializer=_init_worker, initargs=(cfg,)) as pool:
        fill(cfg, engine, sink, pool, time.time())
        if once:
            return 0
        while True:
            written = fill(cfg, engine, sink, pool, time.time())
            if written:
                log.debug("wrote %d minutes", written)
            time.sleep(POLL_S)


# -- inspection -------------------------------------------------------------


def show_plan(cfg: GeneratorConfig, day: date) -> int:
    engine = Engine(cfg)
    planner, tz = engine.planner, engine.world.tz

    def fmt(ts: float | None) -> str:
        return "-" if ts is None else datetime.fromtimestamp(ts, tz).strftime("%m-%d %H:%M")

    print(f"Releases on {day} ({tz.key})")
    for service, planned in planner.releases(day).items():
        for p in planned:
            defect = p.release.defect.kind if p.release.defect else ""
            rollback = f"rollback +{p.rollback_after_s / 60:.0f} min" if defect else ""
            print(
                f"  {service:16} {p.release.tag:14} staging {fmt(p.staging_ts)}  prod {fmt(p.prod_ts)}"
                f"  {defect:12} {rollback}"
            )
    print(f"\nScenarios on {day}")
    for s in planner.scenarios(day):
        target = s.node or s.external or " ".join(x for x in (s.service, s.route, s.callee, s.flag) if x)
        print(f"  {fmt(s.start)} to {fmt(s.end)}  {s.kind:20} {s.cluster:15} {target}")
    return 0


def preview(cfg: GeneratorConfig, cluster: str, at: datetime) -> int:
    engine = Engine(cfg)
    minute = int(at.timestamp()) // 60 * 60
    started = time.perf_counter()
    rows = engine.minute(cluster, minute)
    elapsed = time.perf_counter() - started
    print(f"{cluster} at {datetime.fromtimestamp(minute, engine.world.tz)} ({elapsed * 1000:.0f} ms)")
    for table, batch in rows.items():
        print(f"  {table:15} {len(batch):6} rows")
    roots = [s for s in rows["span"] if s[7] == 1]
    errors = sum(1 for s in roots if s[14] == "error")
    print(
        f"  {len(roots)} traces, {len(rows['span']) / max(1, len(roots)):.1f} spans per trace, "
        f"{100 * errors / max(1, len(roots)):.2f} % failed"
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="crossfold-gen", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p_run = sub.add_parser("run", help="backfill the retention window, then follow real time")
    p_run.add_argument("--once", action="store_true", help="fill missing minutes and exit")
    p_run.add_argument("--migrate", action="store_true", help="apply the schema before generating")
    p_plan = sub.add_parser("plan", help="print the releases and scenarios planned for a day")
    p_plan.add_argument("--date", type=date.fromisoformat, default=date.today())
    p_prev = sub.add_parser("preview", help="generate one minute in memory and summarize it")
    p_prev.add_argument("--cluster", default="harbor-prod")
    p_prev.add_argument("--at", type=datetime.fromisoformat, default=None, help="ISO time, default now")
    p_verify = sub.add_parser("verify", help="check the generated data in ClickHouse")
    p_verify.add_argument("--hours", type=float, default=24, help="how far back to check")
    args = parser.parse_args(argv)
    cfg = config_from_env()

    if args.command == "run":
        try:
            return run(cfg, args.once, args.migrate)
        except KeyboardInterrupt:
            return 0
    if args.command == "plan":
        return show_plan(cfg, args.date)
    if args.command == "preview":
        return preview(cfg, args.cluster, args.at or datetime.now().astimezone())
    return verify(connect(), cfg, hours=args.hours)


if __name__ == "__main__":
    sys.exit(main())
