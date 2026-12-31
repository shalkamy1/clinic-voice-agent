"""Drives one spoken call. The booking rules stay in `Receptionist`; this decides who speaks when."""

import asyncio
import re
import time
from collections.abc import Awaitable, Callable
from contextlib import suppress

from .conversation import Conversation
from .ears import Ears, Heard, HearingError
from .mouth import BYTES_PER_SECOND, Mouth, SpeakingError
from .receptionist import EndReason, Json
from .textnorm import clean, latin_digits, normalize

SILENCE_SECONDS = 10.0
SECOND_SILENCE_SECONDS = 8.0
GOODBYE_SECONDS = 6.0
# People stop for breath inside a phone number.
REST_OF_NUMBER_SECONDS = 2.0
STEP_SECONDS = 0.1
# A sentence that begins this shortly before the end of ours is an answer to it.
OVERLAP_SECONDS = 0.6
SPEAKING_TRIES = 2
# How long after its last sound the page may report that a sentence was heard to the end.
PLAYED_LATE_SECONDS = 3.0

SendJson = Callable[[Json], Awaitable[None]]
SendSound = Callable[[bytes], Awaitable[None]]


def number_is_unfinished(text: str) -> bool:
    """The text ends with the start of a mobile number."""
    match = re.search(r"((?:\d[\s\-]*)+)\W*$", latin_digits(text))
    digits = re.sub(r"\D", "", match[1]) if match else ""
    return 2 <= len(digits) < 11 and digits.startswith("0")


def is_echo(text: str, spoken: str) -> bool:
    """The microphone picked up our own sentence. One or two words may be a real answer, so they stay."""
    words = normalize(text)
    return len(words.split()) >= 3 and words in normalize(spoken)


def _joined(parts: list[Heard]) -> Heard:
    return Heard(" ".join(p.text for p in parts), parts[0].started_at, parts[-1].ended_at)


class VoiceCall:
    def __init__(
        self, conversation: Conversation, ears: Ears, mouth: Mouth, send: SendJson, send_sound: SendSound
    ) -> None:
        self._conversation = conversation
        self._ears = ears
        self._mouth = mouth
        self._send = send
        self._send_sound = send_sound
        self._one_at_a_time = asyncio.Lock()
        self._sentence = 0
        self._speaking = ""
        self._speaking_since = 0.0
        self._last_spoken = ""
        self._played = asyncio.Event()
        self._interrupted = asyncio.Event()
        # When the last sentence had been heard to the end. Infinity: it never was.
        self._heard_at = float("inf")
        self._progress: set[asyncio.Task[None]] = set()
        conversation.on_progress = self._say_meanwhile
        ears.on_partial = self._partial

    def played(self, sentence: int) -> None:
        """The page has played a sentence to its end."""
        if sentence == self._sentence:
            self._played.set()

    def _partial(self, text: str) -> None:
        since = self._ears.speaking_since()
        words = normalize(text)
        if (
            self._speaking
            and since is not None
            and since > self._speaking_since
            and len(words) >= 2
            and words not in normalize(self._speaking)
            and not self._conversation.call.emergency  # that advice is always said to its end
        ):
            self._interrupted.set()

    def _say_meanwhile(self, text: str) -> None:
        task = asyncio.create_task(self.say(text))
        self._progress.add(task)
        task.add_done_callback(self._progress.discard)

    async def say(self, text: str) -> None:
        async with self._one_at_a_time:
            self._sentence += 1
            sentence = self._sentence
            self._heard_at = float("inf")
            self._last_spoken = text
            self._played.clear()
            self._interrupted.clear()
            await self._send({"type": "say", "id": sentence, "text": text})
            for left in reversed(range(SPEAKING_TRIES)):
                try:
                    whole = await self._sound(sentence, text)
                    break
                except SpeakingError as error:
                    print(f"voice: a sentence was not read as written ({error})", flush=True)
                    await self._send({"type": "stop", "again": left > 0})
            else:
                # The text is on the page, so the call can go on.
                await self._send({"type": "unspoken", "id": sentence})
                whole = True
            self._speaking = ""
            if whole:
                self._heard_at = time.perf_counter()
            else:
                await self._send({"type": "stop"})

    async def _sound(self, sentence: int, text: str) -> bool:
        """False when the caller spoke over it."""
        first = 0.0
        sent = 0
        interrupted = asyncio.create_task(self._interrupted.wait())
        sounds = self._mouth.speak(text)
        step: asyncio.Future[bytes | None] | None = None
        try:
            while True:
                step = asyncio.ensure_future(anext(sounds, None))
                await asyncio.wait({step, interrupted}, return_when=asyncio.FIRST_COMPLETED)
                if interrupted.done():
                    return False
                sound = step.result()
                if sound is None:
                    break
                if not first:
                    first = self._speaking_since = time.perf_counter()
                    self._speaking = text
                sent += len(sound)
                await self._send_sound(sound)
            await self._send({"type": "said", "id": sentence})
            left = first + sent / BYTES_PER_SECOND - time.perf_counter()
            played = asyncio.create_task(self._played.wait())
            await asyncio.wait(
                {played, interrupted},
                timeout=max(0.0, left) + PLAYED_LATE_SECONDS,
                return_when=asyncio.FIRST_COMPLETED,
            )
            played.cancel()
            return not interrupted.done()
        finally:
            interrupted.cancel()
            # Also when the caller hangs up in the middle: the sound must stop before it can be closed.
            if step and not step.done():
                step.cancel()
                with suppress(asyncio.CancelledError, SpeakingError):
                    await step
            await sounds.aclose()

    async def _listen(self, seconds: float) -> Heard:
        """One whole thing the caller says. Raises TimeoutError when they say nothing."""
        call = self._conversation.call
        silent_since = time.perf_counter()
        parts: list[Heard] = []
        while True:
            try:
                async with asyncio.timeout(STEP_SECONDS):
                    heard = await self._ears.next()
            except TimeoutError:
                now = time.perf_counter()
                if call.seconds_left() <= 0:
                    seconds = 0.0
                elif self._ears.expecting():
                    silent_since = now
                    continue
                if parts and now - silent_since >= self._patience(parts):
                    return _joined(parts)
                if not parts and now - silent_since >= seconds:
                    raise
                continue
            silent_since = time.perf_counter()
            if heard.started_at < self._heard_at and is_echo(heard.text, self._last_spoken):
                continue
            parts.append(heard)

    def _patience(self, parts: list[Heard]) -> float:
        return REST_OF_NUMBER_SECONDS if number_is_unfinished(_joined(parts).text) else 0.0

    def typed(self, text: str) -> None:
        """In a spoken call too, for a number or a name that was not heard well."""
        if clean(text):
            self._ears.typed(clean(text))
            if self._speaking and not self._conversation.call.emergency:
                self._interrupted.set()

    async def talk(self) -> EndReason:
        """The whole conversation, from the greeting to the goodbye."""
        conversation = self._conversation
        call = conversation.call
        await self.say(conversation.open())
        asked_if_there = False
        while True:
            wait = SECOND_SILENCE_SECONDS if asked_if_there else SILENCE_SECONDS
            left = call.seconds_left() - GOODBYE_SECONDS
            try:
                if left <= 0:
                    raise TimeoutError
                heard = await self._listen(min(wait, left))
            except TimeoutError:
                if call.seconds_left() <= GOODBYE_SECONDS:
                    await self.say(conversation.say("bye_time"))
                    return "time_limit"
                if asked_if_there:
                    await self.say(conversation.say("bye_silence"))
                    return "silence"
                asked_if_there = True
                await self.say(conversation.say("still_there"))
                continue
            except HearingError as error:
                print(f"voice: hearing stopped ({error})", flush=True)
                # Nobody can go on without hearing. The second failure in a row is the one that hands over.
                await call.model_failed()
                await self.say((await call.model_failed()).text)
                return "error"
            asked_if_there = False
            await self._send({"type": "heard", "text": heard.text})
            early = heard.started_at < self._heard_at - OVERLAP_SECONDS
            reply = await conversation.caller_says(heard.text, before_reply=early)
            # "One moment" must never come after the answer: a yes would then not follow the details.
            await asyncio.gather(*self._progress)
            await self.say(reply.text)
            if reply.end:
                return reply.end
