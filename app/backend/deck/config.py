from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

APP_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DECK_",
        env_file=APP_ROOT / ".env",
        extra="ignore",
    )

    database_url: str = f"sqlite:///{(APP_ROOT / 'data' / 'deck.db').as_posix()}"
    cors_origins: str = "http://127.0.0.1:5173,http://localhost:5173"

    @property
    def allowed_origins(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


settings = Settings()
