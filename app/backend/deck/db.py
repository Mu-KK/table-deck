from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


class DatabaseNotConfiguredError(RuntimeError):
    """Raised when the session factory cannot be created."""


# Mutable module state avoids `global` statements while still letting tests point
# the application at an isolated database.
_state: dict[str, Any] = {
    "database_url": settings.database_url,
    "engine": None,
    "session_factory": None,
}


def _prepare_sqlite_dir(url: str) -> None:
    if not url.startswith("sqlite:///"):
        return
    raw = url.removeprefix("sqlite:///")
    if raw and raw != ":memory:":
        Path(raw).parent.mkdir(parents=True, exist_ok=True)


def configure_database(url: str) -> None:
    """Point the application at another database; used by tests."""
    engine: Engine | None = _state["engine"]
    if engine is not None:
        engine.dispose()
    _state["database_url"] = url
    _state["engine"] = None
    _state["session_factory"] = None


def get_engine() -> Engine:
    engine: Engine | None = _state["engine"]
    if engine is not None:
        return engine

    url = str(_state["database_url"])
    _prepare_sqlite_dir(url)
    kwargs: dict[str, Any] = {"future": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    engine = create_engine(url, **kwargs)

    if url.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def _sqlite_pragma(dbapi_conn, _record):  # pragma: no cover - driver hook
            if isinstance(dbapi_conn, sqlite3.Connection):
                cursor = dbapi_conn.cursor()
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.close()

    _state["engine"] = engine
    _state["session_factory"] = sessionmaker(
        bind=engine, expire_on_commit=False, future=True
    )
    return engine


def get_session_factory() -> sessionmaker[Session]:
    factory: sessionmaker[Session] | None = _state["session_factory"]
    if factory is None:
        get_engine()
        factory = _state["session_factory"]
    if factory is None:  # pragma: no cover - defensive
        raise DatabaseNotConfiguredError
    return factory


def get_db() -> Iterator[Session]:
    session = get_session_factory()()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def init_db() -> None:
    from . import models  # noqa: F401

    Base.metadata.create_all(bind=get_engine())
