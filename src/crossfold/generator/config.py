"""Generator settings: seed, traffic scale and scenario rates."""

import os
from dataclasses import dataclass, field

# Share of deploys that ship each defect.
DEFECT_SHARES = {"bad_deploy": 0.10, "memory_leak": 0.04, "n_plus_one": 0.04}

# Mean occurrences per day on production clusters (dependency_slowdown hits every cluster).
DAILY_RATES = {
    "node_pressure": 0.35,
    "dependency_slowdown": 0.5,
    "retry_storm": 0.3,
    "heavy_caller": 0.6,
    "flag_flip": 0.35,
    "config_change": 0.8,
    "planned_drain": 0.25,
}

SCENARIOS = (*DEFECT_SHARES, *DAILY_RATES)


@dataclass(frozen=True, slots=True)
class GeneratorConfig:
    seed: int = 42
    traffic_scale: float = 1.0
    noise: float = 1.0
    deploys_per_day: float = 0.6
    scenario_rates: dict[str, float] = field(default_factory=lambda: {**DEFECT_SHARES, **DAILY_RATES})
    backfill_days: float = 3.0
    workers: int = 4
    world_path: str | None = None

    def rate(self, scenario: str) -> float:
        return self.scenario_rates.get(scenario, 0.0)


def parse_rates(raw: str) -> dict[str, float]:
    """Parse `name=value,name=value` scenario overrides, rejecting unknown names."""
    out: dict[str, float] = {}
    for item in filter(None, (part.strip() for part in raw.split(","))):
        name, _, value = item.partition("=")
        name = name.strip()
        if name not in SCENARIOS:
            raise ValueError(f"unknown scenario {name!r}; known: {', '.join(SCENARIOS)}")
        out[name] = float(value)
    return out


def config_from_env(env: dict[str, str] | None = None) -> GeneratorConfig:
    """Build the config from CROSSFOLD_GEN_* variables."""
    env = dict(os.environ) if env is None else env

    def get(name: str, default: str) -> str:
        return env.get(f"CROSSFOLD_GEN_{name}", "").strip() or default

    rates = {**DEFECT_SHARES, **DAILY_RATES, **parse_rates(get("SCENARIOS", ""))}
    return GeneratorConfig(
        seed=int(get("SEED", "42")),
        traffic_scale=float(get("TRAFFIC_SCALE", "1.0")),
        noise=float(get("NOISE", "1.0")),
        deploys_per_day=float(get("DEPLOYS_PER_DAY", "0.6")),
        scenario_rates=rates,
        backfill_days=float(get("BACKFILL_DAYS", "3")),
        workers=int(get("WORKERS", str(min(4, os.cpu_count() or 1)))),
        world_path=get("WORLD", "") or None,
    )
