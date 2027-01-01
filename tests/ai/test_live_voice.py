"""A spoken booking: a caller with a real voice, the real Gemini services, the real API and database.

The caller's voice is made by a computer, so this does not show how well real people are heard.
Skipped without GOOGLE_API_KEY. Put the key in services/ai/.env, then: npm test -- --only=ai
"""

import array
import asyncio
import json
import time

import pytest
from real import API_URL, KEY, Clinic, cairo
from test_live_gemini import GOOGLE_KEY
from websockets.asyncio.client import connect

from clinic_ai import ears as hearing
from clinic_ai import mouth as speaking
from clinic_ai.api import ApiClient
from clinic_ai.config import BACKUP_GEMINI_MODEL, DEFAULT_GEMINI_MODEL
from clinic_ai.voice_server import Caller, VoiceServer

PAGE = "http://localhost:3100"
PORT = 3192
STEP = 0.1


def for_microphone(sound: bytes) -> bytes:
    """24,000 samples a second to 16,000."""
    a = array.array("h", sound)
    out = array.array("h")
    for i in range(len(a) * 2 // 3 - 1):
        at, part = divmod(i * 3, 2)
        out.append(a[at] if not part else (a[at] + a[at + 1]) // 2)
    return out.tobytes()


class Page:
    """What the website does: plays the sound in real time, and always sends the microphone."""

    def __init__(self) -> None:
        self.told: list[dict[str, object]] = []
        self.free_at = 0.0
        self.sentence = 0
        self.waits: list[float] = []
        self.spoke_until = 0.0
        self.finished: asyncio.Queue[str] = asyncio.Queue()
        self.microphone: asyncio.Queue[bytes] = asyncio.Queue()

    async def send(self, socket) -> None:  # type: ignore[no-untyped-def]
        rest = b""
        size = int(hearing.BYTES_PER_SECOND * STEP)
        while True:
            if not rest and not self.microphone.empty():
                rest = self.microphone.get_nowait()
            piece, rest = rest[:size], rest[size:]
            if piece and not rest:
                self.spoke_until = time.perf_counter() + STEP
            await socket.send(piece.ljust(size, b"\0"))
            await asyncio.sleep(STEP)

    async def read(self, socket) -> None:  # type: ignore[no-untyped-def]
        text = ""
        async for message in socket:
            now = time.perf_counter()
            if isinstance(message, bytes):
                if self.spoke_until:
                    self.waits.append(now - self.spoke_until)
                    self.spoke_until = 0.0
                self.free_at = max(self.free_at, now) + len(message) / speaking.BYTES_PER_SECOND
                continue
            told = json.loads(message)
            self.told.append(told)
            print(f"{now:.1f}", told, flush=True)
            if told["type"] == "say":
                text = told["text"]
            if told["type"] == "said":
                await asyncio.sleep(max(0.0, self.free_at - now))
                await socket.send(json.dumps({"type": "played", "id": told["id"]}))
                self.finished.put_nowait(text)
            if told["type"] in {"ended", "refused"}:
                self.finished.put_nowait("")
                return


@pytest.mark.live
@pytest.mark.skipif(not GOOGLE_KEY, reason="GOOGLE_API_KEY is empty, so a spoken call was NOT made")
async def test_a_spoken_booking(clinic: Clinic) -> None:
    from clinic_ai.gemini import GeminiModel

    caller = speaking.GeminiMouth(GOOGLE_KEY, "Leda")
    lines = {}
    for line in (
        "عايزة كشف مع دكتورة منى بكرة الساعة خمسة ونص مساءً",
        "منى أحمد، زيرو عشرة اتناشر أربعة وتلاتين ستة وخمسين تمانية وسبعين",
        "أيوه",
    ):
        lines[line] = for_microphone(b"".join([sound async for sound in caller.speak(line)]))
    first, details, yes = lines.values()

    async def find(cookies: dict[str, str]) -> Caller | None:
        return Caller(clinic.id) if cookies.get("cvr_visitor") == "me" else None

    api = ApiClient(API_URL, KEY)
    model = GeminiModel(GOOGLE_KEY, DEFAULT_GEMINI_MODEL, BACKUP_GEMINI_MODEL)
    server = VoiceServer(
        api,
        find,
        lambda: model,
        lambda: hearing.GeminiEars(GOOGLE_KEY),
        lambda: speaking.GeminiMouth(GOOGLE_KEY, "Charon"),
    )
    page = Page()
    async with (
        server.listen(PAGE, PORT),
        connect(f"ws://localhost:{PORT}", origin=PAGE, additional_headers={"Cookie": "cvr_visitor=me"}) as socket,
        asyncio.timeout(150),
    ):
        jobs = [asyncio.create_task(page.send(socket)), asyncio.create_task(page.read(socket))]
        heard = await page.finished.get()
        page.microphone.put_nowait(first)
        for _ in range(12):
            heard = await page.finished.get()
            if "ثانية واحدة" in heard:
                continue
            if "تم الحجز" in heard or not heard:
                break
            page.microphone.put_nowait(yes if "أأكد" in heard else details)
        await socket.send(json.dumps({"type": "hangup"}))
        while not any(told["type"] == "ended" for told in page.told):
            await asyncio.sleep(0.1)
        for job in jobs:
            job.cancel()
    await caller.close()
    await model.close()
    await api.close()
    print("seconds from the caller's last word to the first sound:", [round(w, 1) for w in page.waits])
    [saved] = clinic.by_ai()
    assert (saved["doctorId"], saved["startsAt"]) == (clinic.mona, cairo("2026-12-29", "17:30"))
    assert saved["patientPhone"] == "01012345678"
