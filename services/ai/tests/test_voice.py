"""Spoken calls with ears and a mouth that follow a script. No sound is made and Google is not called."""

import array
import asyncio
import json
import time
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import suppress
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fake_api import SERVICE_KEY, FakeApi
from scripted import Chat, ScriptedModel, Step, start_chat, use
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import InvalidStatus

from clinic_ai import voice
from clinic_ai.api import ApiClient
from clinic_ai.ears import Heard, HearingError, SpeechMeter, arabic_letters
from clinic_ai.mouth import SpeakingError, differs, strays
from clinic_ai.receptionist import EndReason, Json
from clinic_ai.voice import VoiceCall, is_echo, number_is_unfinished
from clinic_ai.voice_server import Caller, VoiceServer, find_caller, known_cookies

FIND = use(
    "find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, minute=30, part="evening"
)
BOOK = use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678")
WANTS = "عايز د. منى بكرة خمسة ونص، منى أحمد 01012345678"


class Ears:
    def __init__(self) -> None:
        self.queue: asyncio.Queue[Heard | HearingError] = asyncio.Queue()
        self.since: float | None = None
        self.sound = b""
        self.on_partial: Callable[[str], None] = lambda text: None

    async def open(self, names: Any) -> None: ...

    async def feed(self, sound: bytes) -> None:
        self.sound += sound

    async def next(self) -> Heard:
        heard = await self.queue.get()
        if isinstance(heard, HearingError):
            raise heard
        return heard

    def speaking_since(self) -> float | None:
        return self.since

    def expecting(self) -> bool:
        return False

    def typed(self, text: str) -> None:
        self.say(text)

    def say(self, text: str, began: float = 0.0) -> None:
        now = time.perf_counter()
        self.queue.put_nowait(Heard(text, now + began, now))

    async def close(self) -> None: ...


class Mouth:
    def __init__(self) -> None:
        self.misread = 0
        self.said: list[str] = []

    async def speak(self, text: str) -> AsyncGenerator[bytes]:
        if self.misread:
            self.misread -= 1
            yield b"\1\0"
            raise SpeakingError("differs")
        self.said.append(text)
        yield b"\0\0" * 240

    async def close(self) -> None: ...


class Call:
    """A spoken call with a page that plays everything at once, unless it is told to hold."""

    def __init__(self, chat: Chat) -> None:
        self.chat, self.ears, self.mouth = chat, Ears(), Mouth()
        self.sent: list[Json] = []
        self.hold = False
        self.voice = VoiceCall(chat.conversation, self.ears, self.mouth, self._send, self._sound)
        self.talking = asyncio.create_task(self.voice.talk())

    async def _send(self, message: Json) -> None:
        self.sent.append(message)
        if message["type"] == "said" and not self.hold:
            self.voice.played(message["id"])

    async def _sound(self, sound: bytes) -> None: ...

    @property
    def state(self) -> str:
        return self.sent[-1]["type"] if self.sent else ""

    def last(self, kind: str = "say") -> str:
        return next((m.get("text", "") for m in reversed(self.sent) if m["type"] == kind), "")

    async def until(self, true: Callable[[], bool]) -> None:
        try:
            async with asyncio.timeout(3):
                while not true():  # noqa: ASYNC110
                    await asyncio.sleep(0.01)
        except TimeoutError:
            pytest.fail(f"it never happened. The page got: {self.sent}")

    async def reads_back(self) -> None:
        await self.until(lambda: any(m["type"] == "said" for m in self.sent))
        self.ears.say(WANTS)
        await self.until(lambda: self.last().endswith("أأكد الحجز؟"))


@pytest.fixture
async def begin(monkeypatch: pytest.MonkeyPatch) -> Any:
    monkeypatch.setattr(voice, "STEP_SECONDS", 0.01)
    monkeypatch.setattr(voice, "REST_OF_NUMBER_SECONDS", 0.2)
    calls: list[Call] = []

    async def start(*steps: Step) -> Call:
        calls.append(Call(await start_chat(ScriptedModel(*steps))))
        return calls[-1]

    yield start
    for call in calls:
        call.talking.cancel()
        with suppress(asyncio.CancelledError):
            await call.talking


Begin = Callable[..., Awaitable[Call]]


async def test_books_after_a_spoken_yes(begin: Begin) -> None:
    call = await begin(FIND, BOOK)
    await call.reads_back()
    await call.until(lambda: call.state == "said")
    assert call.chat.api.booked_by_ai() == []
    call.ears.say("أيوه.", began=0.01)
    await call.until(lambda: call.last().startswith("تم الحجز"))
    assert len(call.chat.api.booked_by_ai()) == 1
    assert "ثانية واحدة أشوف لحضرتك." in call.mouth.said


async def test_yes_before_the_details_were_heard_books_nothing(begin: Begin) -> None:
    call = await begin(FIND, BOOK)
    await call.until(lambda: any(m["type"] == "said" for m in call.sent))
    call.hold = True
    call.ears.say(WANTS)
    # The page never says that "one moment" was played, so the read-back waits for its turn.
    await call.until(lambda: call.last() == "ثانية واحدة أشوف لحضرتك.")
    call.hold = False
    call.voice.played(call.sent[-1]["id"])
    await call.until(lambda: call.last().endswith("أأكد الحجز؟") and call.state == "said")
    call.ears.say("أيوه", began=-30)
    await call.until(lambda: [m.get("text", "")[-11:] for m in call.sent].count("أأكد الحجز؟") == 2)
    assert call.chat.api.booked_by_ai() == []


async def test_the_caller_can_speak_over_it(begin: Begin) -> None:
    call = await begin("الكشف بـ 300 جنيه.")
    call.hold = True
    await call.until(lambda: call.state == "said")
    call.ears.since = time.perf_counter()
    call.ears.on_partial("الكشف بكام")
    await call.until(lambda: call.state == "stop")
    call.ears.say("الكشف بكام؟")
    await call.until(lambda: "300" in call.last())


async def test_typing_stops_the_sentence_too(begin: Begin) -> None:
    call = await begin("الكشف بـ 300 جنيه.")
    call.hold = True
    await call.until(lambda: call.state == "said")
    call.voice.typed("  الكشف بكام؟ ")
    await call.until(lambda: "300" in call.last())
    assert {"type": "stop"} in call.sent
    assert call.last("heard") == "الكشف بكام؟"


async def test_its_own_voice_in_the_microphone_is_not_an_answer(begin: Begin) -> None:
    call = await begin()
    call.hold = True
    await call.until(lambda: call.state == "said")
    call.ears.since = time.perf_counter()
    call.ears.on_partial("أقدر أساعد حضرتك")
    call.ears.say("أقدر أساعد حضرتك إزاي", began=-0.1)
    await asyncio.sleep(0.1)
    call.voice.played(1)
    await asyncio.sleep(0.1)
    assert not any(m["type"] in {"stop", "heard"} for m in call.sent)


async def test_emergency_advice_is_said_to_its_end(begin: Begin) -> None:
    call = await begin()
    await call.until(lambda: call.state == "said")
    call.hold = True
    call.ears.say("بنتي مش بتتنفس")
    await call.until(lambda: "123" in call.last() and call.state == "said")
    call.ears.since = time.perf_counter()
    call.ears.on_partial("طيب عايز ميعاد")
    call.voice.typed("طيب عايز ميعاد")
    await asyncio.sleep(0.05)
    assert {"type": "stop"} not in call.sent


async def test_a_breath_inside_a_number_does_not_cut_it(begin: Begin) -> None:
    call = await begin("تمام.")
    await call.until(lambda: call.state == "said")
    call.ears.say("منى أحمد 010123456")
    await asyncio.sleep(0.08)
    call.ears.say("78")
    await call.until(lambda: call.last() == "تمام.")
    assert call.last("heard") == "منى أحمد 010123456 78"
    assert call.chat.call._state.phone == "01012345678"


async def test_a_misread_sentence_is_said_again_then_only_shown(begin: Begin) -> None:
    call = await begin("تمام.", "حاضر.")
    await call.until(lambda: call.state == "said")
    call.mouth.misread = 1
    call.ears.say("طيب")
    await call.until(lambda: "تمام." in call.mouth.said)
    call.mouth.misread = 2
    call.ears.say("ماشي يعني")
    await call.until(lambda: call.state == "unspoken")
    assert "حاضر." not in call.mouth.said
    # The page must not say "speak now" while the sentence is being said again.
    assert [m["again"] for m in call.sent if m["type"] == "stop"] == [True, True, False]


async def test_silence_is_asked_about_once_and_then_ends(
    begin: Begin, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(voice, "SILENCE_SECONDS", 0.05)
    monkeypatch.setattr(voice, "SECOND_SILENCE_SECONDS", 0.05)
    call = await begin()
    async with asyncio.timeout(3):
        assert await call.talking == "silence"
    assert len(call.mouth.said) == 3


async def test_time_runs_out(begin: Begin) -> None:
    call = await begin()
    call.chat.clock.move(178)
    async with asyncio.timeout(3):
        reason: EndReason = await call.talking
    assert reason == "time_limit"


async def test_lost_hearing_ends_the_call_with_the_clinics_number(begin: Begin) -> None:
    call = await begin()
    call.ears.queue.put_nowait(HearingError("closed"))
    async with asyncio.timeout(3):
        assert await call.talking == "error"
    assert any(c.isdigit() for c in call.last())


@pytest.mark.parametrize(
    ("text", "unfinished"),
    [
        ("010123456", True),
        ("رقمي ٠١٠ ١٢", True),
        ("01012345678", False),
        ("الساعة 5:30", False),
        ("أيوه", False),
    ],
)
def test_unfinished_numbers(text: str, unfinished: bool) -> None:
    assert number_is_unfinished(text) is unfinished


def test_short_answers_are_never_an_echo() -> None:
    assert not is_echo("أيوه", "أيوه، أأكد الحجز؟")
    assert is_echo("أأكد الحجز بكرة", "تحب أأكد الحجز بكرة؟")


def test_what_was_read_is_compared_with_the_text() -> None:
    text = "الميعاد 5:30 مساءً مع د. منى السيد"
    assert not differs(text, text)
    assert not differs("الساعة 7 مساءً", "الساعة 7:00 مساءً")
    assert differs("الساعة 7 مساءً", "الساعة 7:30 مساءً")
    assert differs("الميعاد 6:30 مساءً مع د. منى السيد", text)
    assert strays("أكيد، أنا أقدر أساعدك في الموضوع ده", text)
    assert not strays("الميعاد 5:30 مساءً", text)


def test_hebrew_letters_become_arabic() -> None:
    text = arabic_letters("דרסי")
    assert not any("֐" <= c <= "׿" for c in text)


def test_the_end_of_speech_is_noticed() -> None:
    def piece(level: int) -> bytes:
        return array.array("h", [level, -level] * 800).tobytes()

    meter = SpeechMeter()
    ended = [meter.add(piece(3000 if 5 <= i < 15 else 20), i * 0.1) for i in range(30)]
    assert ended.count(True) == 1
    assert 21 <= ended.index(True) <= 23


# --- The server ---

SITE = "http://localhost:3100"
ACCOUNT = uuid4()


class Running:
    def __init__(self, url: str, api: FakeApi) -> None:
        self.url, self.api = url, api

    def open(self, path: str, cookie: str = "cvr_visitor=mine", origin: str = SITE) -> connect:
        return connect(self.url + path, origin=origin, additional_headers={"Cookie": cookie})  # type: ignore[arg-type]


@pytest.fixture
async def server() -> Any:
    api = FakeApi()

    async def find(cookies: dict[str, str]) -> Caller | None:
        if cookies.get("cvr_visitor") != "mine":
            return None
        return Caller(UUID(str(api.clinic_id)), ACCOUNT if cookies.get("cvr_patient") == "mona" else None)

    client = ApiClient("http://api.test", SERVICE_KEY, transport=api.transport(), retry_wait=0)
    voices = VoiceServer(client, find, lambda: ScriptedModel(FIND, BOOK), Ears, Mouth)
    async with voices.listen(SITE, 0) as running:
        port = next(iter(running.sockets)).getsockname()[1]
        yield Running(f"ws://localhost:{port}", api)


async def read_until(page: ClientConnection, kind: str, ending: str = "") -> Json:
    async with asyncio.timeout(3):
        while True:
            message = await page.recv()
            if isinstance(message, str):
                read: Json = json.loads(message)
                if read["type"] == kind and read.get("text", "").endswith(ending):
                    return read


async def test_a_typed_call_books_and_is_saved(server: Running) -> None:
    async with server.open("/chat") as page:
        await read_until(page, "say")
        await page.send(json.dumps({"type": "typed", "text": WANTS}))
        await read_until(page, "say", "أأكد الحجز؟")
        await page.send(json.dumps({"type": "typed", "text": "أيوه"}))
        said = await read_until(page, "say")
        assert said["text"].startswith("تم الحجز")
        await page.send(json.dumps({"type": "hangup"}))
        ended = await read_until(page, "ended")
    assert (ended["saved"], ended["result"]) == (True, "booked")


async def test_a_closed_page_still_leaves_a_record(server: Running) -> None:
    async with server.open("/voice") as page:
        await read_until(page, "say")
        await page.send(b"\0\0" * 1600)
        for wrong in ("not json", "[]", '{"type":"typed"}', '{"type":"played","id":"x"}'):
            await page.send(wrong)
    async with asyncio.timeout(3):
        while not server.api.sent("endCall"):  # noqa: ASYNC110
            await asyncio.sleep(0.01)


@pytest.mark.parametrize("answers", ["hangup", "closed page"])
async def test_leaving_in_the_middle_of_a_sentence_keeps_the_record(
    server: Running, monkeypatch: pytest.MonkeyPatch, answers: str
) -> None:
    async def slow(self: Mouth, text: str) -> AsyncGenerator[bytes]:
        yield b"\0\0" * 240
        await asyncio.sleep(30)

    monkeypatch.setattr(Mouth, "speak", slow)
    async with server.open("/voice") as page:
        await read_until(page, "say")
        await page.recv()  # the first sound
        if answers == "hangup":
            await page.send(json.dumps({"type": "hangup"}))
            assert (await read_until(page, "ended"))["saved"] is True
    async with asyncio.timeout(3):
        while not server.api.sent("endCall"):  # noqa: ASYNC110
            await asyncio.sleep(0.01)


async def test_one_call_at_a_time(server: Running) -> None:
    async with server.open("/chat") as first:
        await read_until(first, "ready")
        async with server.open("/voice") as second:
            assert (await read_until(second, "refused"))["code"] == "busy"


async def test_a_page_without_a_clinic_is_refused(server: Running) -> None:
    for cookie in ("", "cvr_visitor=someone"):
        async with server.open("/voice", cookie=cookie) as page:
            assert (await read_until(page, "refused"))["code"] == "no_session"


async def test_another_website_cannot_call(server: Running) -> None:
    with pytest.raises(InvalidStatus):
        async with server.open("/voice", origin="http://evil.example"):
            pass


def test_a_broken_cookie_is_no_cookie() -> None:
    assert known_cookies(None) == {}
    assert known_cookies("other=1; cvr_visitor=a.b; cvr_patient=") == {"cvr_visitor": "a.b"}


async def test_only_a_logged_in_patient_is_named_when_the_call_starts(server: Running) -> None:
    clinic = str(server.api.clinic_id)
    for cookie, sent in (
        ("cvr_visitor=mine", {"clinicId": clinic}),
        ("cvr_visitor=mine; cvr_patient=mona", {"clinicId": clinic, "accountId": str(ACCOUNT)}),
    ):
        async with server.open("/chat", cookie=cookie) as page:
            await read_until(page, "ready")
            await page.send(json.dumps({"type": "hangup"}))
            await read_until(page, "ended")
        assert server.api.sent("startCall")[-1] == sent


async def test_the_api_says_who_calls() -> None:
    account: Json | None = None

    def answer(request: httpx.Request) -> httpx.Response:
        if "cvr_visitor=mine" not in request.headers["Cookie"]:
            return httpx.Response(401, json={})
        if request.url.path == "/v1/session":
            return httpx.Response(200, json={"clinicId": str(ACCOUNT)})
        assert (request.url.path, "cvr_patient=p" in request.headers["Cookie"]) == ("/v1/account", True)
        return httpx.Response(200, json={"account": account})

    async def find(**cookies: str) -> Caller | None:
        return await find_caller("http://api.test", cookies, httpx.MockTransport(answer))

    assert await find() is None
    assert await find(cvr_visitor="ended") is None
    assert await find(cvr_visitor="mine") == Caller(ACCOUNT, None)
    assert await find(cvr_visitor="mine", cvr_patient="p") == Caller(ACCOUNT, None)
    account = {"id": str(ACCOUNT)}
    assert await find(cvr_visitor="mine", cvr_patient="p") == Caller(ACCOUNT, ACCOUNT)
