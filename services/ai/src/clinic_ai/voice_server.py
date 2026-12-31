"""Calls from the website, spoken or typed: uv run python -m clinic_ai.voice_server

The page opens a WebSocket on this computer, on /voice or /chat. For a spoken call it sends the microphone
as 16 kHz PCM and gets 24 kHz PCM back. docs/ARCHITECTURE.md has the messages. No sound is saved. The clinic
and the patient come from the visitor's cookies, so a page cannot name someone else's.
"""

import asyncio
import io
import json
import sys
import time
from collections.abc import Awaitable, Callable, Coroutine
from contextlib import AbstractAsyncContextManager, suppress
from dataclasses import dataclass
from http.cookies import CookieError, SimpleCookie
from uuid import UUID

import httpx
from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from .api import ApiClient, ApiError, ApiUnavailable
from .chat import SPEAKER, Line, talk
from .config import BACKUP_GEMINI_MODEL, Config, ConfigError, load_env_file, read_config
from .conversation import Conversation
from .ears import Ears, HearingError
from .model import Model
from .mouth import Mouth
from .receptionist import EndReason, Json, Receptionist
from .voice import VoiceCall

VISITOR = "cvr_visitor"
PATIENT = "cvr_patient"
# A tenth of a second of sound is 3,200 bytes.
MAX_MESSAGE_BYTES = 32_768
MAX_TYPED = 500

Send = Callable[[Json], Awaitable[None]]


@dataclass(frozen=True)
class Caller:
    clinic: UUID
    # None for a guest. Then the call is not kept for the patient.
    account: UUID | None = None


FindCaller = Callable[[dict[str, str]], Awaitable[Caller | None]]


async def find_caller(
    api_url: str, cookies: dict[str, str], transport: httpx.AsyncBaseTransport | None = None
) -> Caller | None:
    """The clinic copy of this visitor and the patient who is logged in, or None without a clinic copy."""
    if VISITOR not in cookies:
        return None
    header = {"Cookie": "; ".join(f"{name}={value}" for name, value in cookies.items())}
    async with httpx.AsyncClient(base_url=api_url, timeout=5.0, transport=transport) as http:
        try:
            session = await http.get("/v1/session", headers=header)
            if session.status_code == 401:
                return None
            clinic = UUID(session.raise_for_status().json()["clinicId"])
            if PATIENT not in cookies:
                return Caller(clinic)
            answer = await http.get("/v1/account", headers=header)
            account = answer.raise_for_status().json()["account"]
            return Caller(clinic, UUID(account["id"]) if account else None)
        except (httpx.HTTPError, ValueError, KeyError) as error:
            raise ApiUnavailable(type(error).__name__) from error


def known_cookies(header: str | None) -> dict[str, str]:
    try:
        cookies = SimpleCookie(header or "")
    except CookieError:
        return {}
    return {
        name: cookies[name].value for name in (VISITOR, PATIENT) if name in cookies and cookies[name].value
    }


class VoiceServer:
    def __init__(
        self,
        api: ApiClient,
        find_caller: FindCaller,
        model: Callable[[], Model],
        ears: Callable[[], Ears],
        mouth: Callable[[], Mouth],
    ) -> None:
        self._api = api
        self._find_caller = find_caller
        self._model = model
        self._ears = ears
        self._mouth = mouth
        self._busy = False

    def listen(self, web_url: str, port: int) -> AbstractAsyncContextManager[Server]:
        # Another website open in the same browser must not be able to start a call.
        return serve(
            self.handle,
            "localhost",
            port,
            origins=[web_url],  # type: ignore[list-item]
            max_size=MAX_MESSAGE_BYTES,
            compression=None,
        )

    async def handle(self, page: ServerConnection) -> None:
        async def send(message: Json) -> None:
            with suppress(ConnectionClosed):
                await page.send(json.dumps(message, ensure_ascii=False))

        async def send_sound(sound: bytes) -> None:
            with suppress(ConnectionClosed):
                await page.send(sound)

        # The free service allows five sessions at once, and one call uses up to three.
        if self._busy:
            return await send({"type": "refused", "code": "busy"})
        self._busy = True
        try:
            call = await self._start(page, send)
            if call:
                path = page.request.path if page.request else ""
                if path == "/chat":
                    await self._chat(call, page, send)
                else:
                    await self._voice(call, page, send, send_sound)
        finally:
            self._busy = False

    async def _start(self, page: ServerConnection, send: Send) -> Receptionist | None:
        cookies = known_cookies(page.request.headers.get("Cookie") if page.request else None)
        try:
            caller = await self._find_caller(cookies)
            if caller is None:
                await send({"type": "refused", "code": "no_session"})
                return None
            return await Receptionist.start(self._api, caller.clinic, account_id=caller.account)
        except ApiError as error:
            await send({"type": "refused", "code": error.code, "resetsAt": error.details.get("resetsAt")})
        except ApiUnavailable:
            await send({"type": "refused", "code": "api_down"})
        return None

    async def _voice(
        self,
        call: Receptionist,
        page: ServerConnection,
        send: Send,
        send_sound: Callable[[bytes], Awaitable[None]],
    ) -> None:
        call.by_voice = True
        conversation = Conversation(call, self._model())
        ears, mouth = self._ears(), self._mouth()
        voice = VoiceCall(conversation, ears, mouth, send, send_sound)

        def told(message: Json) -> None:
            if message["type"] == "played":
                voice.played(int(message["id"]))
            elif message["type"] == "typed":
                voice.typed(str(message["text"])[:MAX_TYPED])

        try:
            await ears.open(call.names())
        except (HearingError, TimeoutError) as error:
            print(f"voice: hearing did not start ({type(error).__name__})", flush=True)
            await send({"type": "refused", "code": "no_hearing"})
            await ears.close()
            await mouth.close()
            await self._finish(conversation, "error", send)
            return
        try:
            await self._until_over(page, conversation, voice.talk, told, ears.feed, send)
        finally:
            await ears.close()
            await mouth.close()

    async def _chat(self, call: Receptionist, page: ServerConnection, send: Send) -> None:
        lines: asyncio.Queue[Line] = asyncio.Queue()
        out: asyncio.Queue[str] = asyncio.Queue()
        conversation = Conversation(call, self._model(), on_progress=out.put_nowait)

        async def read(seconds: float) -> Line:
            async with asyncio.timeout(seconds):
                return await lines.get()

        def told(message: Json) -> None:
            if message["type"] == "typed":
                lines.put_nowait(Line(str(message["text"])[:MAX_TYPED], time.perf_counter()))

        async def show() -> None:
            while True:
                text = (await out.get()).removeprefix(SPEAKER)
                await send({"type": "say", "text": text})
                out.task_done()

        async def whole() -> EndReason:
            reason = await talk(conversation, read, out.put_nowait)
            await out.join()
            return reason

        async def no_sound(sound: bytes) -> None:
            return None

        showing = asyncio.create_task(show())
        try:
            await self._until_over(page, conversation, whole, told, no_sound, send)
        finally:
            showing.cancel()

    async def _until_over(
        self,
        page: ServerConnection,
        conversation: Conversation,
        talking_to_the_end: Callable[[], Coroutine[None, None, EndReason]],
        told: Callable[[Json], None],
        sound: Callable[[bytes], Awaitable[None]],
        send: Send,
    ) -> None:
        call = conversation.call
        await send({"type": "ready", "callId": str(call.call_id), "seconds": call.seconds_left()})
        reason: EndReason = "error"
        talking = asyncio.create_task(talking_to_the_end())
        listening = asyncio.create_task(_from_page(page, told, sound))
        try:
            await asyncio.wait({talking, listening}, return_when=asyncio.FIRST_COMPLETED)
            reason = talking.result() if talking.done() else "caller_left"
        finally:
            for task in (talking, listening):
                if not task.done():
                    task.cancel()
                    try:
                        await task
                    except asyncio.CancelledError:
                        pass
                    except Exception as error:  # nothing may stop the call record from being saved
                        print(f"voice: stopping failed ({type(error).__name__})", flush=True)
            # Also when the page was closed, so that the call record is not lost.
            await self._finish(conversation, reason, send)

    async def _finish(self, conversation: Conversation, reason: EndReason, send: Send) -> None:
        call_id = str(conversation.call.call_id)
        try:
            ended = await conversation.finish(reason)
        except (ApiError, ApiUnavailable) as error:
            print(f"voice: the call record was not saved ({error})", flush=True)
            return await send({"type": "ended", "callId": call_id, "saved": False})
        await send({"type": "ended", "callId": call_id, "saved": True, "result": ended["call"]["result"]})


async def _from_page(
    page: ServerConnection, told: Callable[[Json], None], sound: Callable[[bytes], Awaitable[None]]
) -> None:
    """Ends when the caller hangs up or closes the page."""
    with suppress(ConnectionClosed):
        async for message in page:
            if isinstance(message, bytes):
                await sound(message)
                continue
            with suppress(ValueError, KeyError, TypeError):
                read = json.loads(message)
                if read["type"] == "hangup":
                    return
                told(read)


async def _main(config: Config) -> None:
    from .ears import GeminiEars
    from .gemini import GeminiModel
    from .mouth import GeminiMouth

    api = ApiClient(config.api_url, config.ai_service_key)
    key = config.google_api_key
    model = GeminiModel(key, config.gemini_model, BACKUP_GEMINI_MODEL)
    server = VoiceServer(
        api,
        lambda cookies: find_caller(config.api_url, cookies),
        lambda: model,
        lambda: GeminiEars(key),
        lambda: GeminiMouth(key, config.voice_name),
    )
    try:
        async with server.listen(config.web_url, config.voice_port) as running:
            print(f"Ready for calls from {config.web_url} on port {config.voice_port}", flush=True)
            await running.serve_forever()
    finally:
        await model.close()
        await api.close()


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors="replace")
    load_env_file()
    try:
        config = read_config()
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2
    if not config.google_api_key:
        print("GOOGLE_API_KEY is empty. Put a free key in services/ai/.env", file=sys.stderr)
        return 2
    try:
        asyncio.run(_main(config))
    except KeyboardInterrupt:
        return 0
    except OSError as error:
        print(f"Port {config.voice_port} cannot be opened: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
