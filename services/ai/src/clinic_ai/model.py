"""The one small interface between the conversation and a language model (NFR-7).

Nothing here or in the conversation imports a model library.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

Json = dict[str, Any]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters: Json


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: Json


@dataclass(frozen=True)
class CallerSaid:
    text: str


@dataclass(frozen=True)
class AssistantSaid:
    """A sentence the code said by itself."""

    text: str


@dataclass(frozen=True)
class ToolResult:
    call: ToolCall
    result: Json


@dataclass(frozen=True)
class ModelTurn:
    text: str = ""
    calls: Sequence[ToolCall] = ()
    # What the adapter must send back unchanged, such as thought signatures. Only the adapter reads it.
    raw: Any = field(default=None, compare=False)


Item = CallerSaid | AssistantSaid | ToolResult | ModelTurn


class ModelError(Exception):
    """The model did not give a usable answer."""


class Model(Protocol):
    async def reply(
        self, *, instructions: str, history: Sequence[Item], tools: Sequence[ToolSpec]
    ) -> ModelTurn: ...
