from dataclasses import replace
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from crossfold.generator.config import DAILY_RATES, DEFECT_SHARES, GeneratorConfig, parse_rates
from crossfold.generator.engine import COLUMNS, Engine
from crossfold.generator.topology import READY_S, STEP_S
from crossfold.generator.world import load_world, parse_world

TZ = ZoneInfo("Europe/Amsterdam")
PROD = "harbor-prod"
DAY = date(2026, 11, 4)  # a Wednesday


def minute_at(hour: int, minute: int = 0, day: date = DAY) -> int:
    return int(datetime(day.year, day.month, day.day, hour, minute, tzinfo=TZ).timestamp())


def only(**rates: float) -> GeneratorConfig:
    """Config with every scenario off except the given ones."""
    base = dict.fromkeys((*DEFECT_SHARES, *DAILY_RATES), 0.0)
    return GeneratorConfig(scenario_rates={**base, **rates})


@pytest.fixture(scope="module")
def world():
    return load_world()


def test_world_rejects_unknown_call_target(world):
    from importlib import resources

    import yaml

    doc = yaml.safe_load(resources.files("crossfold.generator").joinpath("worlds/harbor-market.yaml").read_text())
    doc["services"]["cart"]["routes"]["GET /carts/{id}"]["calls"].append({"to": "nowhere", "route": "GET /x"})
    with pytest.raises(ValueError, match="unknown target nowhere"):
        parse_world(doc)


def test_parse_rates_rejects_unknown_names():
    assert parse_rates("bad_deploy=0.2, node_pressure=0") == {"bad_deploy": 0.2, "node_pressure": 0.0}
    with pytest.raises(ValueError, match="unknown scenario"):
        parse_rates("typo=1")


def test_minute_is_deterministic(world):
    m = minute_at(19, 30)
    a = Engine(GeneratorConfig(), world).minute(PROD, m)
    b = Engine(GeneratorConfig(), world).minute(PROD, m)
    assert a == b
    c = Engine(GeneratorConfig(seed=7), world).minute(PROD, m)
    assert a["span"] != c["span"]


def test_rows_match_their_columns(world):
    rows = Engine(GeneratorConfig(), world).minute(PROD, minute_at(12))
    for table, batch in rows.items():
        assert all(len(r) == len(COLUMNS[table]) for r in batch), table


def test_traces_are_well_formed(world):
    spans = Engine(only(), world).minute(PROD, minute_at(19))["span"]
    cols = {name: i for i, name in enumerate(COLUMNS["span"])}
    by_id = {(s[cols["trace_id"]], s[cols["span_id"]]): s for s in spans}
    roots: dict[str, int] = {}
    for s in spans:
        trace, parent = s[cols["trace_id"]], s[cols["parent_span_id"]]
        roots[trace] = roots.get(trace, 0) + s[cols["is_trace_root"]]
        if not parent:
            assert s[cols["is_trace_root"]] == 1
            continue
        p = by_id[(trace, parent)]
        child_end = s[cols["ts"]] + timedelta(milliseconds=s[cols["duration_ms"]])
        parent_end = p[cols["ts"]] + timedelta(milliseconds=p[cols["duration_ms"]] + 1)
        assert s[cols["ts"]] >= p[cols["ts"]] and child_end <= parent_end
        if s[cols["kind"]] == "server":
            assert p[cols["kind"]] == "client" and p[cols["peer_service"]] == s[cols["service"]]
    assert set(roots.values()) == {1}


def test_traffic_follows_the_daily_curve(world):
    e = Engine(only(), world)
    night = len(e.minute(PROD, minute_at(3))["span"])
    evening = len(e.minute(PROD, minute_at(19))["span"])
    assert evening > 5 * night


def test_rollout_replaces_every_replica(world):
    e = Engine(only(), world)
    planned = next(
        p for d in range(10) for ps in e.planner.releases(DAY + timedelta(days=d)).values() for p in ps if p.prod_ts
    )
    service, tag = planned.release.service, planned.release.tag
    replicas = world.services[service].replicas_in(world.clusters[PROD])
    before = e.topo.pods(PROD, service, planned.prod_ts - 1)
    during = e.topo.pods(PROD, service, planned.prod_ts + 1)
    after = e.topo.pods(PROD, service, planned.prod_ts + replicas * STEP_S + READY_S + 1)
    assert all(p.release.tag != tag for p in before)
    assert any(p.release.tag == tag for p in during) and len(during) <= replicas + 1
    assert [p.release.tag for p in after] == [tag] * replicas and all(p.ready for p in after)


def test_bad_deploy_rolls_back_to_the_previous_release(world):
    e = Engine(only(bad_deploy=1.0), world)
    planned = next(p for ps in e.planner.releases(DAY).values() for p in ps if p.prod_ts)
    service = planned.release.service
    previous = e.planner.rollout(PROD, service, planned.prod_ts - 1).release.tag
    after = e.planner.rollout(PROD, service, planned.prod_ts + planned.rollback_after_s + 1)
    assert after.kind == "rollback" and after.release.tag == previous


def test_memory_leak_oom_kills_pods(world):
    e = Engine(only(memory_leak=1.0), world)
    planned = next(p for ps in e.planner.releases(DAY).values() for p in ps if p.prod_ts)
    leak = planned.release.defect.leak_minutes * 60
    pods = e.topo.pods(PROD, planned.release.service, planned.prod_ts + leak + 300)
    assert any(p.restarts >= 1 and p.last_restart_reason == "OOMKilled" for p in pods)


def test_drain_moves_every_pod_off_the_node(world):
    cfg = replace(only(planned_drain=3.0), deploys_per_day=0)
    e = Engine(cfg, world)
    drain = next(
        s for d in range(10) for s in e.planner.scenarios(DAY + timedelta(days=d)) if s.kind == "planned_drain"
    )
    pods = e.topo.cluster_pods(PROD, drain.evict_at + 120)
    assert pods and all(p.node != drain.node for p in pods)


def test_no_scenarios_when_all_rates_are_zero(world):
    e = Engine(replace(only(), deploys_per_day=0.6), world)
    for d in range(14):
        day = DAY + timedelta(days=d)
        assert e.planner.scenarios(day) == ()
        assert all(p.release.defect is None for ps in e.planner.releases(day).values() for p in ps)


def test_bad_deploy_slows_requests_end_to_end(world):
    bad, clean = Engine(only(bad_deploy=1.0), world), Engine(only(), world)
    cols = {name: i for i, name in enumerate(COLUMNS["span"])}

    def median_ms(engine: Engine, service: str, route: str, start: float) -> float:
        out = sorted(
            s[cols["duration_ms"]]
            for i in range(8)
            for s in engine.minute(PROD, int(start // 60) * 60 + 60 * i)["span"]
            if s[cols["kind"]] == "server" and s[cols["service"]] == service and s[cols["route"]] == route
        )
        assert len(out) > 20
        return out[len(out) // 2]

    # Defect draws don't shift the schedule, so both engines deploy the same releases at the same times.
    planned = next(
        p
        for d in range(30)
        for ps in bad.planner.releases(DAY + timedelta(days=d)).values()
        for p in ps
        if p.prod_ts and p.release.service == "payments"
    )
    route = planned.release.defect.routes[0]
    replicas = world.services["payments"].replicas_in(world.clusters[PROD])
    window = planned.prod_ts + replicas * STEP_S + READY_S + 60
    assert median_ms(bad, "payments", route, window) > 1.4 * median_ms(clean, "payments", route, window)
