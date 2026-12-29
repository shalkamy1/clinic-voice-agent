"""Settings from the environment, and from services/ai/.env when it exists."""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

DEFAULT_API_URL = "http://localhost:3101"
# Free tier, text output, function calling. Checked on 2026-12-28 at
# https://aistudio.google.com/docs/models/gemini-3.8-flash and .../docs/pricing
DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"
MIN_KEY_LENGTH = 32


class ConfigError(Exception):
    """A setting is missing or wrong."""


@dataclass(frozen=True)
class Config:
    api_url: str
    ai_service_key: str = field(repr=False)
    google_api_key: str = field(repr=False)
    gemini_model: str


def load_env_file() -> None:
    """Read services/ai/.env. Values already in the environment win."""
    load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)


def read_config(env: Mapping[str, str] | None = None) -> Config:
    env = os.environ if env is None else env
    key = env.get("AI_SERVICE_KEY", "").strip()
    if len(key) < MIN_KEY_LENGTH:
        raise ConfigError(f"AI_SERVICE_KEY must have at least {MIN_KEY_LENGTH} characters")
    return Config(
        api_url=(env.get("API_URL", "").strip() or DEFAULT_API_URL).rstrip("/"),
        ai_service_key=key,
        google_api_key=env.get("GOOGLE_API_KEY", "").strip(),
        gemini_model=env.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL,
    )
