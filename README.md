# Crossfold

Crossfold reconstructs what happened inside a system by joining evidence that normally lives in separate tools: Kubernetes infrastructure state, application traces and errors, deploys and other changes, and a product map of which routes belong to which user-facing features.

It answers questions like:

> Did checkout's p95 spike because its node was under memory pressure, or because a deploy regressed the payments service it calls?

One ClickHouse database holds all of it, so that question is one query instead of four dashboards.

## Status

Milestone M0: the data layer. ClickHouse, the schema and a demo data generator run with one command. The API and UI come next; see the [build order](docs/scope.md#build-order).

## Quick start

Requires Docker with Compose.

```bash
cp .env.example .env
docker compose up -d
docker compose logs -f generator
```

The generator backfills 3 days of a simulated grocery delivery platform (about 5 minutes), then keeps writing in real time. Check the result:

```bash
docker compose run --rm --no-deps generator verify
```

ClickHouse listens on `127.0.0.1:8123` (user and password from `.env`).

## Docs

- [docs/scope.md](docs/scope.md): what Crossfold does, what v1 includes, and the build order.
- [docs/schema.md](docs/schema.md): the data contract every collector and the demo generator write to.
- [docs/generator.md](docs/generator.md): the demo data generator, its world, scenarios and controls.

## Development

```bash
python -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest
.venv/bin/ruff check src tests
```

## License

[Apache-2.0](LICENSE)
