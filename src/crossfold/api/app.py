"""HTTP entry point: the JSON API under /api and the built web UI everywhere else."""

import os
import time
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from crossfold.api import errors, features, incidents, infra, overview, releases, review, services
from crossfold.api.core import client, known_clusters, one

UI_DIR = Path(os.environ.get("CROSSFOLD_UI_DIR", Path(__file__).resolve().parents[1] / "ui"))


def create_app() -> FastAPI:
    app = FastAPI(title="Crossfold", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json")
    for module in (overview, services, infra, incidents, features, errors, releases, review):
        app.include_router(module.router, prefix="/api")

    @app.get("/api/health")
    def health():
        client().command("SELECT 1")
        return {"ok": True}

    @app.get("/api/meta")
    def meta():
        bounds = one("SELECT toUInt32(min(m)) AS first, toUInt32(max(m)) AS last FROM {db}.txn_1m")
        return {
            "clusters": [{"name": c, "environment": env} for c, env in known_clusters()],
            "now": int(time.time()),
            "data": {"first": bounds.get("first"), "last": bounds.get("last")},
        }

    if UI_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=UI_DIR / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path.startswith("api/"):
                raise HTTPException(404)
            target = (UI_DIR / path).resolve()
            if path and target.is_file() and UI_DIR.resolve() in target.parents:
                return FileResponse(target)
            return FileResponse(UI_DIR / "index.html")

    return app


app = create_app()


def main() -> None:
    uvicorn.run(
        "crossfold.api.app:app",
        host=os.environ.get("CROSSFOLD_API_HOST", "0.0.0.0"),
        port=int(os.environ.get("CROSSFOLD_API_PORT", "8000")),
        proxy_headers=True,
        workers=int(os.environ.get("CROSSFOLD_API_WORKERS", "1")),
    )


if __name__ == "__main__":
    main()
