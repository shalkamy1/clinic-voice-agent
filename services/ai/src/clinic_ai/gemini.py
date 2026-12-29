"""Gemini behind the Model interface, through the Interactions API.

NOT RUN against the real service: no key was available when this was written. The tests check what is
sent and how an answer is read, with a fake HTTP transport.
"""

import json
from collections.abc import Sequence
from typing import Any

from google import genai
from google.genai import types

from .model import (
    AssistantSaid,
    CallerSaid,
    Item,
    Json,
    ModelError,
    ModelTurn,
    ToolCall,
    ToolResult,
    ToolSpec,
)


class GeminiModel:
    def __init__(self, api_key: str, model: str, *, http_options: types.HttpOptions | None = None) -> None:
        self._client = genai.Client(api_key=api_key, http_options=http_options)
        self._model = model

    async def reply(
        self, *, instructions: str, history: Sequence[Item], tools: Sequence[ToolSpec]
    ) -> ModelTurn:
        request: Json = {
            "model": self._model,
            "system_instruction": instructions,
            "input": [step for item in history for step in _steps(item)],
            # Nothing is kept on Google's side by this API, and thought signatures are sent back by us.
            "store": False,
            "generation_config": {"thinking_level": "low"},
        }
        if tools:
            request["tools"] = [
                {"type": "function", "name": t.name, "description": t.description, "parameters": t.parameters}
                for t in tools
            ]
        try:
            answer: Any = await self._client.aio.interactions.create(**request)
            steps = [
                step.model_dump(mode="json", by_alias=True, exclude_none=True) for step in answer.steps or []
            ]
        except Exception as error:  # the library has several unrelated error types
            raise ModelError(f"{type(error).__name__}: {error}") from error
        return _read(steps)

    async def close(self) -> None:
        await self._client.aio.aclose()


def _text(text: str) -> list[Json]:
    return [{"type": "text", "text": text}]


def _steps(item: Item) -> list[Json]:
    match item:
        case CallerSaid(text):
            return [{"type": "user_input", "content": _text(text)}]
        case AssistantSaid(text):
            return [{"type": "model_output", "content": _text(text)}]
        case ToolResult(call, result):
            return [
                {
                    "type": "function_result",
                    "name": call.name,
                    "call_id": call.id,
                    "result": _text(json.dumps(result, ensure_ascii=False)),
                }
            ]
        case ModelTurn():
            return list(item.raw or [])


def _read(steps: list[Json]) -> ModelTurn:
    text = "".join(
        part.get("text", "")
        for step in steps
        if step.get("type") == "model_output"
        for part in step.get("content") or []
        if part.get("type") == "text"
    )
    calls = [
        ToolCall(id=step["id"], name=step["name"], arguments=dict(step.get("arguments") or {}))
        for step in steps
        if step.get("type") == "function_call"
    ]
    return ModelTurn(text=text.strip(), calls=calls, raw=steps)
