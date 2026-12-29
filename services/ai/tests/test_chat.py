"""The typed chat: goodbye rules, start errors and the missing key."""

import asyncio
import io
import os
import subprocess
import sys
import time
from collections.abc import Awaitable, Callable
from typing import Any

import pytest
from fake_api import SERVICE_KEY, FakeApi, Refused
from scripted import ScriptedModel, Step, start_chat, use

from clinic_ai.api import ApiClient
from clinic_ai.chat import Line, TerminalReader, run_call, talk
from clinic_ai.model import ModelTurn


def typed(*lines: str | float | Line | None) -> Callable[[float], Awaitable[Line | None]]:
    """A number means the caller stays silent. A text is typed when it is asked for."""
    left = list(lines)

    async def read(seconds: float) -> Line | None:
        line = left.pop(0) if left else None
        if isinstance(line, float):
            raise TimeoutError
        return Line(line, time.perf_counter()) if isinstance(line, str) else line

    return read


async def run(api: FakeApi, model: ScriptedModel, *lines: str | float | Line | None) -> tuple[int, str]:
    out: list[str] = []
    client = ApiClient("http://api.test", SERVICE_KEY, transport=api.transport(), retry_wait=0)
    code = await run_call(client, model, api.clinic_id, typed(*lines), out.append)
    return code, "\n".join(out)


async def test_a_whole_booking_in_the_terminal() -> None:
    api = FakeApi()
    model = ScriptedModel(
        use(
            "find_times",
            specialty="general",
            day_kind="tomorrow",
            time_kind="prayer",
            prayer="maghrib",
            relation="after",
        ),
        "المتاح 5:30 مساءً أو 6:00 مساءً. أنهي يناسبك؟",
        use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678"),
        use("end_call"),
    )
    code, out = await run(
        api, model, "كشف بكرة بعد المغرب", "", "الأولاني، منى أحمد 01012345678", "أيوه", "لا شكرًا"
    )
    assert code == 0
    assert "تم تأكيد حجزك" in out
    assert "نتيجة المكالمة: booked" in out
    assert "من خيالك" in out  # FR-DEM-5
    assert len(api.booked_by_ai()) == 1


async def test_leaving_ends_the_call() -> None:
    for last in ("/end", None):
        api = FakeApi()
        _, out = await run(api, ScriptedModel(), last)
        assert "abandoned" in out
        assert api.call["ended"]["endReason"] == "caller_left"


async def test_silence_asks_once_then_says_goodbye() -> None:
    api = FakeApi()
    _, out = await run(api, ScriptedModel("أهلاً."), 1.0, "الو", 1.0, 1.0)
    assert out.count("حضرتك لسه معايا؟") == 2
    assert api.call["ended"]["endReason"] == "silence"


def booking_model(*more: Step) -> ScriptedModel:
    return ScriptedModel(
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, minute_phrase="half"),
        use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678"),
        *more,
    )


REQUEST = "عايز د. منى بكرة خمسة ونص، منى أحمد 01012345678"


@pytest.mark.parametrize("answer", ["أيوه", "أيوه معاك", "الو"])
async def test_yes_to_are_you_there_does_not_book(answer: str) -> None:
    api = FakeApi()
    _, out = await run(api, booking_model(), REQUEST, 1.0, answer, None)
    assert out.count("أأكد الحجز؟") == 2  # the details are read again
    assert api.booked_by_ai() == []
    assert api.sent("confirmProposal") == []


async def test_yes_after_the_second_reading_books() -> None:
    api = FakeApi()
    await run(api, booking_model(), REQUEST, 1.0, "أيوه", "أيوه", None)
    assert len(api.booked_by_ai()) == 1


async def test_a_yes_typed_before_the_read_back_does_not_book() -> None:
    api = FakeApi()
    early = Line("تمام", time.perf_counter())
    _, out = await run(api, booking_model(), REQUEST, early, None)
    assert out.count("أأكد الحجز؟") == 2
    assert api.booked_by_ai() == []
    assert "تمام" in [line["text"] for line in api.call["ended"]["transcript"]]

    api = FakeApi()
    await run(api, booking_model(), REQUEST, Line("تمام", time.perf_counter()), "تمام", None)
    assert len(api.booked_by_ai()) == 1


async def test_another_line_typed_early_is_still_answered() -> None:
    api = FakeApi()
    early = Line("هو الكشف بكام؟", time.perf_counter())
    _, out = await run(api, booking_model("الكشف بـ 300 جنيه."), REQUEST, early, None)
    assert "الكشف بـ 300 جنيه." in out


async def test_the_terminal_reader_keeps_the_time_a_line_arrived(monkeypatch: pytest.MonkeyPatch) -> None:
    """The real reader, a slow model, and both lines sent at once."""

    class Slow(ScriptedModel):
        async def reply(self, **arguments: Any) -> ModelTurn:
            await asyncio.sleep(0.05)
            return await super().reply(**arguments)

    monkeypatch.setattr(sys, "stdin", io.StringIO(f"{REQUEST}\nتمام\n"))
    api = FakeApi()
    client = ApiClient("http://api.test", SERVICE_KEY, transport=api.transport(), retry_wait=0)
    steps = booking_model().steps
    out: list[str] = []
    await run_call(client, Slow(*steps), api.clinic_id, TerminalReader(), out.append)
    assert "\n".join(out).count("أأكد الحجز؟") == 2
    assert api.booked_by_ai() == []


async def test_says_goodbye_before_the_deadline() -> None:
    chat = await start_chat(ScriptedModel())
    out: list[str] = []

    async def read(seconds: float) -> Line | None:
        assert seconds <= 178
        chat.clock.move(178.5)
        raise TimeoutError

    assert await talk(chat.conversation, read, out.append) == "time_limit"
    assert "وقت المكالمة خلص" in out[-1]
    assert chat.call.seconds_left() > 0


async def test_a_crash_still_saves_the_call() -> None:
    api = FakeApi()
    with pytest.raises(AssertionError, match="no more steps"):
        await run(api, ScriptedModel(), "أهلاً")
    assert api.call["ended"]["endReason"] == "error"


async def test_a_record_that_cannot_be_saved_is_reported() -> None:
    api = FakeApi()
    api.fail("endCall", "500", "500", "500")
    code, out = await run(api, ScriptedModel(), None)
    assert code == 1
    assert "متحفظش" in out


@pytest.mark.parametrize("code", ["clinic_not_found", "visitor_limit_reached", "daily_limit_reached"])
async def test_start_errors_are_explained(code: str) -> None:
    api = FakeApi()
    limits = {"resetsAt": "2026-12-29T00:00:00+02:00"} if "limit" in code else {}
    api.start_error = Refused(429 if limits else 404, code, **limits)
    exit_code, out = await run(api, ScriptedModel())
    assert exit_code == 1
    assert ("00:00 يوم 29/12" in out) == bool(limits)


@pytest.mark.parametrize(("key", "message"), [("x" * 32, "GOOGLE_API_KEY is empty"), ("", "AI_SERVICE_KEY")])
def test_missing_keys_stop_the_command(key: str, message: str) -> None:
    env = {**os.environ, "AI_SERVICE_KEY": key, "GOOGLE_API_KEY": ""}
    command = [sys.executable, "-m", "clinic_ai.chat", "--clinic-id", "11111111-1111-4111-8111-111111111111"]
    done = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", env=env, check=False)
    assert done.returncode == 2
    assert message in done.stderr
