"""The command that the calls page shows, started as a real program."""

import os
import subprocess
import sys

from real import Clinic


def run(clinic: Clinic, **env: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, "-m", "clinic_ai.chat", "--clinic-id", str(clinic.id)],
        input="/end\n", capture_output=True, encoding="utf-8", timeout=60, env={**os.environ, **env},
    )  # fmt: skip


def test_without_a_google_key_it_says_so_and_starts_no_call(clinic: Clinic) -> None:
    done = run(clinic, GOOGLE_API_KEY="")
    assert done.returncode == 2
    assert "GOOGLE_API_KEY is empty" in done.stderr
    assert clinic.get("/calls")["calls"] == []


def test_leaving_at_once_is_a_call_on_the_dashboard(clinic: Clinic) -> None:
    """A made-up key is enough here: the model is not asked before the caller says something."""
    done = run(clinic, GOOGLE_API_KEY="not-a-real-key")
    assert done.returncode == 0, done.stderr
    assert "من خيالك" in done.stdout  # FR-DEM-5
    assert "جوجل ممكن تستخدم النص" in done.stdout  # NFR-4
    assert "ذكاء الاصطناعي" in done.stdout  # R-1
    [call] = clinic.get("/calls")["calls"]
    assert call["result"] == "abandoned"
