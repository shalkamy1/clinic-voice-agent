"""Settings from the environment, and from services/ai/.env when it exists."""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

DEFAULT_API_URL = "http://localhost:3101"
# Both have a free tier, text output and function calling. Checked on 2026-12-31 at
# https://ai.google.dev/gemini-api/docs/pricing. That day the first answered in about 1.3 seconds, the
# second stopped for minutes, larger free models took about 12 seconds, and 3.8-flash refused.
DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite"
# Takes over when the first one does not answer.
BACKUP_GEMINI_MODEL = "gemini-3.5-flash-lite"
# The website that may open a spoken call, and the voice of the receptionist. The names are at
# https://aistudio.google.com/docs/speech-generation
DEFAULT_WEB_URL = "http://localhost:3100"
DEFAULT_VOICE_PORT = 3102
DEFAULT_VOICE_NAME = "Charon"
MIN_KEY_LENGTH = 32


class ConfigError(Exception):
    """A setting is missing or wrong."""


@dataclass(frozen=True)
class Config:
    api_url: str
    ai_service_key: str = field(repr=False)
    google_api_key: str = field(repr=False)
    gemini_model: str
    web_url: str = DEFAULT_WEB_URL
    voice_port: int = DEFAULT_VOICE_PORT
    voice_name: str = DEFAULT_VOICE_NAME


def load_env_file() -> None:
    """Read services/ai/.env. Values already in the environment win."""
    load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)


def read_config(env: Mapping[str, str] | None = None) -> Config:
    env = os.environ if env is None else env
    key = env.get("AI_SERVICE_KEY", "").strip()
    if len(key) < MIN_KEY_LENGTH:
        raise ConfigError(f"AI_SERVICE_KEY must have at least {MIN_KEY_LENGTH} characters")
    port = env.get("VOICE_PORT", "").strip() or str(DEFAULT_VOICE_PORT)
    if not port.isdecimal() or not 0 < int(port) < 65536:
        raise ConfigError("VOICE_PORT must be a port number")
    return Config(
        api_url=(env.get("API_URL", "").strip() or DEFAULT_API_URL).rstrip("/"),
        ai_service_key=key,
        google_api_key=env.get("GOOGLE_API_KEY", "").strip(),
        gemini_model=env.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL,
        web_url=(env.get("WEB_URL", "").strip() or DEFAULT_WEB_URL).rstrip("/"),
        voice_port=int(port),
        voice_name=env.get("VOICE_NAME", "").strip() or DEFAULT_VOICE_NAME,
    )
