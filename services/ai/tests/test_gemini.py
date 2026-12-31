"""What the adapter sends and how it reads an answer, over a fake HTTP connection. Not the real service."""

import asyncio
import json
from typing import Any

import httpx2
import pytest
from google.genai import types

from clinic_ai.gemini import GeminiModel
from clinic_ai.model import AssistantSaid, CallerSaid, ModelError, ToolResult
from clinic_ai.tools import tool_specs

STEPS: list[dict[str, Any]] = [
    {"type": "thought", "signature": "c2lnbmVk"},
    {
        "type": "function_call",
        "id": "f1",
        "name": "find_times",
        "arguments": {"day_kind": "any", "time_kind": "any"},
    },
]


def model_with(answers: list[tuple[int, Any]], seen: list[dict[str, Any]]) -> GeminiModel:
    def handle(request: httpx2.Request) -> httpx2.Response:
        seen.append({"url": str(request.url), "body": json.loads(request.content)})
        status, steps = answers.pop(0)
        if status != 200:
            return httpx2.Response(
                status, json={"error": {"code": status, "message": "quota", "status": "X"}}
            )
        body = {"id": "i1", "status": "completed", "model": "m", "steps": steps}
        return httpx2.Response(200, json=body)

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(handle))
    options = types.HttpOptions(httpx_async_client=http, retry_options=types.HttpRetryOptions(attempts=1))
    return GeminiModel("fake-key", "gemini-3.5-flash-lite", http_options=options)


async def test_a_tool_call_and_its_result_go_round() -> None:
    seen: list[dict[str, Any]] = []
    text = [{"type": "model_output", "content": [{"type": "text", "text": "تحب يوم إيه؟"}]}]
    model = model_with([(200, STEPS), (200, text)], seen)
    history: list[Any] = [AssistantSaid("أهلاً"), CallerSaid("أقرب ميعاد")]
    turn = await model.reply(instructions="تعليمات", history=history, tools=tool_specs(["d1"]))
    assert [(c.id, c.name, c.arguments) for c in turn.calls] == [
        ("f1", "find_times", {"day_kind": "any", "time_kind": "any"})
    ]
    history += [turn, ToolResult(turn.calls[0], {"status": "options"})]
    second = await model.reply(instructions="تعليمات", history=history, tools=tool_specs(["d1"]))
    assert second.text == "تحب يوم إيه؟"
    assert not second.calls

    body = seen[1]["body"]
    assert seen[1]["url"].endswith("/interactions")
    assert body["model"] == "gemini-3.5-flash-lite"
    assert body["store"] is False
    assert body["system_instruction"] == "تعليمات"
    assert [step["type"] for step in body["input"]] == [
        "model_output", "user_input", "thought", "function_call", "function_result",
    ]  # fmt: skip
    assert body["input"][2]["signature"] == "c2lnbmVk"
    assert body["input"][4]["call_id"] == "f1"
    assert json.loads(body["input"][4]["result"][0]["text"]) == {"status": "options"}
    assert body["tools"][0]["name"] == "find_times"


@pytest.mark.parametrize("status", [429, 400])
async def test_errors_become_one_kind(status: int) -> None:
    model = model_with([(status, None)] * 5, [])
    with pytest.raises(ModelError):
        await model.reply(instructions="x", history=[CallerSaid("x")], tools=[])


async def test_another_model_takes_over_and_stays(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("clinic_ai.gemini.TRY_SECONDS", 0.5)
    asked: list[str] = []
    down = {"first"}
    text = [{"type": "model_output", "content": [{"type": "text", "text": "أهلاً"}]}]

    async def handle(request: httpx2.Request) -> httpx2.Response:
        model = json.loads(request.content)["model"]
        asked.append(model)
        if model in down:
            await asyncio.sleep(5)
        body = {"id": "i1", "status": "completed", "model": model, "steps": text}
        return httpx2.Response(200, json=body)

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(handle))
    options = types.HttpOptions(httpx_async_client=http, retry_options=types.HttpRetryOptions(attempts=1))
    gemini = GeminiModel("fake-key", "first", "second", http_options=options)
    for _ in range(2):
        turn = await gemini.reply(instructions="x", history=[CallerSaid("x")], tools=[])
        assert turn.text == "أهلاً"
    assert asked == ["first", "second", "second"]
    down.add("second")
    with pytest.raises(ModelError):
        await gemini.reply(instructions="x", history=[CallerSaid("x")], tools=[])
