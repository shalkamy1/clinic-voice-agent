"""The call page's WebSocket, the real API and its real cookies. Only the language model is a script."""

import asyncio
import json
from typing import Any

import httpx
from contract import check_answer
from real import API_URL, KEY
from scripted import ScriptedModel
from websockets.asyncio.client import connect

from clinic_ai.api import ApiClient
from clinic_ai.voice_server import VoiceServer, find_caller

SITE = "http://localhost:3100"


def no_sound() -> Any:
    raise AssertionError("A typed call uses no sound")


async def test_only_what_a_patient_says_while_logged_in_is_kept_for_them() -> None:
    api = ApiClient(API_URL, KEY)
    server = VoiceServer(
        api, lambda cookies: find_caller(API_URL, cookies), lambda: ScriptedModel(), no_sound, no_sound
    )
    async with httpx.AsyncClient(base_url=API_URL) as browser, server.listen(SITE, 0) as running:
        port = next(iter(running.sockets)).getsockname()[1]

        async def ask(method: str, path: str, body: Any = None) -> Any:
            answer = await browser.request(method, path, json=body)
            check_answer(method, path, answer.status_code, answer.json())
            return answer.json()

        async def chat(text: str) -> str:
            cookies = "; ".join(f"{cookie.name}={cookie.value}" for cookie in browser.cookies.jar)
            page_of = connect(
                f"ws://localhost:{port}/chat", origin=SITE, additional_headers={"Cookie": cookies}
            )  # type: ignore[arg-type]
            async with asyncio.timeout(20), page_of as page:
                said = 0
                async for message in page:
                    told = json.loads(message)
                    if told["type"] == "say":
                        said += 1
                        # The greeting, then the answer.
                        await page.send(
                            json.dumps({"type": "typed", "text": text} if said == 1 else {"type": "hangup"})
                        )
                    elif told["type"] == "ended":
                        assert told["saved"] is True
                        return str(told["callId"])
            raise AssertionError("The call did not end")

        await ask("POST", "/v1/session")
        as_guest = await chat("عايز أكلم موظف، رقمي 01066666666")
        me = {"name": "منى أحمد", "phone": "01012345678", "password": "made-up-password"}
        await ask("POST", "/v1/account", me)
        assert await ask("GET", "/v1/account/calls") == {"calls": []}

        kept = await chat("عايزة أكلم موظف، أنا منى أحمد")
        calls = (await ask("GET", "/v1/account/calls"))["calls"]
        assert [call["id"] for call in calls] == [kept]
        lines = (await ask("GET", f"/v1/account/calls/{kept}"))["transcript"]
        assert "عايزة أكلم موظف، أنا منى أحمد" in [line["text"] for line in lines]

        await ask("POST", "/v1/account/logout")
        await chat("عايز أكلم موظف")
        await ask("POST", "/v1/account/login", {"phone": me["phone"], "password": me["password"]})
        assert (await ask("GET", "/v1/account/calls"))["calls"] == calls
        # The clinic still sees every call.
        assert {as_guest, kept} < {call["id"] for call in (await ask("GET", "/v1/calls"))["calls"]}
    await api.close()
