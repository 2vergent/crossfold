# Crossfold

Crossfold reconstructs what happened inside a system by joining evidence that normally lives in separate tools: Kubernetes infrastructure state, application traces and errors, deploys and other changes, and a product map of which routes belong to which user-facing features.

It answers questions like:

> Did checkout's p95 spike because its node was under memory pressure, or because a deploy regressed the payments service it calls?

One ClickHouse database holds all of it, so that question is one query instead of four dashboards.

## Status

Early design. Nothing runs yet. Start with:

- [docs/scope.md](docs/scope.md): what Crossfold does, what v1 includes, and the build order.
- [docs/schema.md](docs/schema.md): the data contract every collector and the demo generator write to.
- [docs/generator.md](docs/generator.md): the synthetic data generator behind the public demo.

## License

[Apache-2.0](LICENSE)
