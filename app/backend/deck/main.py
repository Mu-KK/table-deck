from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import APP_ROOT, settings
from .db import init_db
from .routers import meetings, pages, projects
from .schemas import HealthRead


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="Table Deck API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health", response_model=HealthRead, tags=["system"])
    def health():
        return HealthRead(status="ok", app="table-deck", version="0.1.0")

    app.include_router(meetings.router, prefix="/api")
    app.include_router(projects.router, prefix="/api")
    app.include_router(pages.router, prefix="/api")

    dist = APP_ROOT / "frontend" / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")

    return app


app = create_app()
