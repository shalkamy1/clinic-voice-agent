"""The typed chat: uv run python -m clinic_ai.chat --clinic-id <uuid>"""

import argparse
import asyncio
import io
import sys
import threading
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from .api import ApiClient, ApiError, ApiUnavailable
from .config import BACKUP_GEMINI_MODEL, Config, ConfigError, load_env_file, read_config
from .conversation import Conversation
from .model import Model
from .phrases import START_ERRORS
from .receptionist import EndReason, Json, Receptionist
from .textnorm import clean

LEAVE = "/end"
SPEAKER = "الاستقبال: "
# Typing is slower than talking, so the silence here is longer than it will be by voice.
SILENCE_SECONDS = 45.0
SECOND_SILENCE_SECONDS = 25.0
# Say goodbye a little before the API's deadline.
GOODBYE_SECONDS = 2.0

NOTICE = f"""\
تجربة لعيادة وهمية. استخدم اسم ورقم موبايل من خيالك، مش بياناتك الحقيقية.
نص المكالمة بيتمسح مع نسختك من العيادة. جوجل ممكن تستخدم النص لتحسين منتجاتها.
اكتب {LEAVE} عشان تقفل المكالمة.
"""


@dataclass(frozen=True)
class Line:
    text: str
    # time.perf_counter() when it arrived, which can be long before it is read.
    at: float


# Returns the next line, or None when the caller has left. Raises TimeoutError after the seconds given.
ReadLine = Callable[[float], Awaitable[Line | None]]
Write = Callable[[str], None]


async def talk(conversation: Conversation, read: ReadLine, write: Write) -> EndReason:
    """The whole conversation, from the greeting to the goodbye."""
    call = conversation.call
    write(f"الاستقبال: {conversation.open()}")
    shown_at = time.perf_counter()
    asked_if_there = False
    while True:
        left = call.seconds_left() - GOODBYE_SECONDS
        wait = min(SECOND_SILENCE_SECONDS if asked_if_there else SILENCE_SECONDS, left)
        try:
            line = await read(wait) if wait > 0 else Line("", shown_at)
        except TimeoutError:
            line = Line("", shown_at)
            if call.seconds_left() > GOODBYE_SECONDS:
                if asked_if_there:
                    write(f"الاستقبال: {conversation.say('bye_silence')}")
                    return "silence"
                asked_if_there = True
                write(f"الاستقبال: {conversation.say('still_there')}")
                shown_at = time.perf_counter()
                continue
        if line is None or line.text.strip() == LEAVE:
            return "caller_left"
        if call.seconds_left() <= GOODBYE_SECONDS and not clean(line.text):
            write(f"الاستقبال: {conversation.say('bye_time')}")
            return "time_limit"
        if not clean(line.text):
            continue
        asked_if_there = False
        reply = await conversation.caller_says(line.text, before_reply=line.at <= shown_at)
        write(f"الاستقبال: {reply.text}")
        shown_at = time.perf_counter()
        if reply.end:
            return reply.end


async def run_call(api: ApiClient, model: Model, clinic_id: UUID, read: ReadLine, write: Write) -> int:
    try:
        call = await Receptionist.start(api, clinic_id)
    except ApiError as error:
        text = START_ERRORS.get(error.code, f"الـ API رفض المكالمة: {error}")
        write(text.format(resets=_when(error.details.get("resetsAt"))))
        return 1
    except ApiUnavailable as error:
        write(f"مش قادر أوصل للـ API. اتأكد إنه شغال. ({error})")
        return 1
    write(NOTICE)
    conversation = Conversation(call, model, on_progress=lambda text: write(f"الاستقبال: {text}"))
    reason: EndReason = "error"
    try:
        reason = await talk(conversation, read, write)
    finally:
        # Also after a crash or Ctrl+C, so the call record is not lost.
        saved = await _finish(conversation, reason, write)
    return 0 if saved else 1


async def _finish(conversation: Conversation, reason: EndReason, write: Write) -> bool:
    try:
        ended: Json = await conversation.finish(reason)
    except (ApiError, ApiUnavailable) as error:
        write(f"المكالمة خلصت، بس سجلها متحفظش: {error}")
        return False
    for confirmation in ended["confirmations"]:
        write(f"رسالة التأكيد (مبتتبعتش، للعرض بس): {confirmation['textAr']}")
    write(f"نتيجة المكالمة: {ended['call']['result']}")
    return True


def _when(value: str | None) -> str:
    if value is None:
        return "نص الليل"
    at = datetime.fromisoformat(value)
    return f"{at:%H:%M} يوم {at.day}/{at.month}"


class TerminalReader:
    """Reads lines in a thread, because a normal read cannot be given a time limit on Windows."""

    def __init__(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._lines: asyncio.Queue[Line | None] = asyncio.Queue()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self) -> None:
        try:
            for line in sys.stdin:
                self._loop.call_soon_threadsafe(self._lines.put_nowait, Line(line, time.perf_counter()))
            self._loop.call_soon_threadsafe(self._lines.put_nowait, None)
        except RuntimeError:
            pass  # the chat is over

    async def __call__(self, seconds: float) -> Line | None:
        async with asyncio.timeout(seconds):
            return await self._lines.get()


async def _main(config: Config, clinic_id: UUID) -> int:
    from .gemini import GeminiModel  # the only place that picks a model library

    api = ApiClient(config.api_url, config.ai_service_key)
    model = GeminiModel(config.google_api_key, config.gemini_model, BACKUP_GEMINI_MODEL)
    try:
        return await run_call(api, model, clinic_id, TerminalReader(), lambda text: print(text, flush=True))
    finally:
        await model.close()
        await api.close()


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(
        prog="clinic_ai.chat", description="Typed chat with the clinic receptionist"
    )
    parser.add_argument(
        "--clinic-id", type=UUID, required=True, help="shown on the calls page of the website"
    )
    arguments = parser.parse_args(argv)
    load_env_file()
    try:
        config = read_config()
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2
    if not config.google_api_key:
        print(
            "GOOGLE_API_KEY is empty, so the chat cannot run. Put a free key in services/ai/.env",
            file=sys.stderr,
        )
        return 2
    try:
        return asyncio.run(_main(config, arguments.clinic_id))
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
