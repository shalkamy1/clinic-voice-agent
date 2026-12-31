"""Hearing: sound from the caller in, one text for each thing they say out."""

import array
import asyncio
import math
import time
from collections.abc import Callable, Sequence
from contextlib import suppress
from dataclasses import dataclass
from typing import Protocol

from google import genai
from google.genai import types

from .textnorm import clean

# Checked on 2026-12-31 at https://ai.google.dev/gemini-api/docs/pricing: free, 88 languages, Egyptian Arabic.
HEARING_MODEL = "gemini-transcribe-live-1"
SAMPLE_RATE = 16_000
BYTES_PER_SECOND = SAMPLE_RATE * 2
# Quiet for this long means that the caller has finished.
QUIET_SECONDS = 0.7
# Google normally sends the text 0.2 seconds after that. A noise that was not speech gets no text.
TEXT_SECONDS = 1.5

# The service sometimes writes one Arabic word with Hebrew letters of the same sound.
_HEBREW = str.maketrans("אבגדהוזחטיכךלמםנןסעפףצץקרשת", "ابجدهوزحطيككلممننسعففضضقرشت")


class HearingError(Exception):
    """The caller cannot be heard."""


@dataclass(frozen=True)
class Heard:
    text: str
    # time.perf_counter() when the caller began and stopped speaking.
    started_at: float
    ended_at: float


class Ears(Protocol):
    # Called with the unfinished text while the caller is still speaking.
    on_partial: Callable[[str], None]

    async def open(self, names: Sequence[str]) -> None: ...
    async def feed(self, sound: bytes) -> None: ...
    async def next(self) -> Heard: ...
    def speaking_since(self) -> float | None: ...
    def expecting(self) -> bool: ...
    def typed(self, text: str) -> None: ...
    async def close(self) -> None: ...


class SpeechMeter:
    """Finds where speech starts and stops from the loudness, against the noise of the room."""

    LOUD = 250.0
    ABOVE_NOISE = 3.0
    START_SECONDS = 0.12

    def __init__(self) -> None:
        self._noise = 100.0
        self._loud_for = 0.0
        self.since: float | None = None
        self.last_loud = 0.0

    def add(self, sound: bytes, now: float) -> bool:
        """True when the caller has just finished speaking."""
        samples = array.array("h", sound[: len(sound) // 2 * 2])
        if not samples:
            return False
        level = math.sqrt(sum(s * s for s in samples) / len(samples))
        seconds = len(samples) / SAMPLE_RATE
        if level > max(self.LOUD, self._noise * self.ABOVE_NOISE):
            # Steady noise, such as a fan that was just turned on, slowly becomes the noise of the room.
            self._noise += (level - self._noise) * min(1.0, seconds * 0.05)
            self._loud_for += seconds
            self.last_loud = now
            if self.since is None and self._loud_for >= self.START_SECONDS:
                self.since = now - self._loud_for
            return False
        self._noise += (level - self._noise) * min(1.0, seconds * 2)
        if self.since is None:
            self._loud_for = 0.0
            return False
        if now - self.last_loud < QUIET_SECONDS:
            return False
        self.since = None
        self._loud_for = 0.0
        return True


def arabic_letters(text: str) -> str:
    return text.translate(_HEBREW)


class GeminiEars:
    def __init__(self, api_key: str) -> None:
        self._client = genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version="v1beta"))
        self._meter = SpeechMeter()
        self._heard: asyncio.Queue[Heard | HearingError] = asyncio.Queue()
        self._tasks: list[asyncio.Task[None]] = []
        self._session: genai.live.AsyncSession | None = None
        self._ready = asyncio.Event()
        self._closed = asyncio.Event()
        self._started_at = 0.0
        self._last_text_at = 0.0
        self.on_partial: Callable[[str], None] = lambda text: None

    async def open(self, names: Sequence[str]) -> None:
        self._tasks.append(asyncio.create_task(self._listen(list(names))))
        async with asyncio.timeout(10):
            await self._ready.wait()
        if self._session is None:
            raise HearingError("could not open")

    async def _listen(self, names: list[str]) -> None:
        config = types.LiveConnectConfig(
            response_modalities=[types.Modality.TEXT],
            input_audio_transcription=types.AudioTranscriptionConfig(
                language_codes=["ar-EG", "en-US"], custom_vocabulary=names
            ),
        )
        try:
            async with self._client.aio.live.connect(model=HEARING_MODEL, config=config) as session:
                self._session = session
                self._ready.set()
                while not self._closed.is_set():
                    # `receive` ends after each turn, so it is called again for the next one.
                    async for message in session.receive():
                        self._read(message)
        except Exception as error:  # the library has several unrelated error types
            if not self._closed.is_set():
                self._heard.put_nowait(HearingError(type(error).__name__))
        finally:
            self._session = None
            self._ready.set()

    def _read(self, message: types.LiveServerMessage) -> None:
        content = message.server_content
        if content is None:
            return
        partial = content.interim_input_transcription
        if partial and partial.text:
            self.on_partial(arabic_letters(partial.text))
        final = content.input_transcription
        text = clean(arabic_letters(final.text)).lstrip(".،, ") if final and final.text else ""
        if text:
            now = time.perf_counter()
            started = self._started_at or now
            self._started_at = 0.0
            self._last_text_at = now
            self._heard.put_nowait(Heard(text, started, min(now, self._meter.last_loud or now)))

    async def feed(self, sound: bytes) -> None:
        session = self._session
        if session is None:
            return
        finished = self._meter.add(sound, time.perf_counter())
        if self._meter.since and not self._started_at and self._meter.last_loud > self._last_text_at:
            self._started_at = max(self._meter.since, self._last_text_at)
        try:
            await session.send_realtime_input(
                audio=types.Blob(data=sound, mime_type=f"audio/pcm;rate={SAMPLE_RATE}")
            )
            if finished:
                await session.send_realtime_input(audio_stream_end=True)
        except Exception as error:
            if not self._closed.is_set():
                self._heard.put_nowait(HearingError(type(error).__name__))
            self._session = None

    async def next(self) -> Heard:
        heard = await self._heard.get()
        if isinstance(heard, HearingError):
            raise heard
        return heard

    def speaking_since(self) -> float | None:
        return self._meter.since

    def expecting(self) -> bool:
        """The caller is speaking, or has just stopped and the text has not come yet."""
        waited = time.perf_counter() - self._meter.last_loud
        if self._started_at and waited > QUIET_SECONDS + TEXT_SECONDS:
            self._started_at = 0.0
        return self._started_at > 0

    def typed(self, text: str) -> None:
        now = time.perf_counter()
        self._heard.put_nowait(Heard(text, now, now))

    async def close(self) -> None:
        self._closed.set()
        for task in self._tasks:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        await self._client.aio.aclose()
