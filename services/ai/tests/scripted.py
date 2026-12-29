"""A model that follows a script. It proves the code around a model, not that a model understands."""

from collections.abc import Callable, Sequence
from typing import Any
from uuid import UUID

from fake_api import SERVICE_KEY, FakeApi

from clinic_ai.api import ApiClient
from clinic_ai.conversation import Conversation
from clinic_ai.model import Item, ModelError, ModelTurn, ToolCall, ToolResult, ToolSpec
from clinic_ai.receptionist import Receptionist, Reply

Step = str | ModelTurn | Exception | list[ModelTurn] | Callable[[Sequence[Item]], ModelTurn]


def use(name: str, /, **arguments: Any) -> ModelTurn:
    return ModelTurn(calls=[ToolCall(f"call-{name}", name, arguments)])


class ScriptedModel:
    def __init__(self, *steps: Step) -> None:
        self.steps = list(steps)
        self.instructions: list[str] = []
        self.histories: list[list[Item]] = []

    async def reply(
        self, *, instructions: str, history: Sequence[Item], tools: Sequence[ToolSpec]
    ) -> ModelTurn:
        if not tools:  # the summary at the end
            return ModelTurn(text="المتصل كان بيسأل عن العيادة.")
        self.instructions.append(instructions)
        self.histories.append(list(history))
        if not self.steps:
            raise AssertionError("the script has no more steps, and the model was asked")
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if isinstance(step, str):
            return ModelTurn(text=step)
        if isinstance(step, ModelTurn):
            return step
        assert callable(step)
        return step(history)

    @property
    def last_result(self) -> dict[str, Any]:
        results = [i.result for i in self.histories[-1] if isinstance(i, ToolResult)]
        return results[-1]


class Clock:
    """Moves the API's clock and the stopwatch of the call together."""

    def __init__(self, api: FakeApi) -> None:
        self._api = api
        self._seconds = 0.0

    def __call__(self) -> float:
        return self._seconds

    def move(self, seconds: float) -> None:
        from datetime import timedelta

        self._seconds += seconds
        self._api.now += timedelta(seconds=seconds)


class Chat:
    """A started conversation with everything a test wants to look at."""

    def __init__(self, api: FakeApi, client: ApiClient, conversation: Conversation, clock: Clock) -> None:
        self.api, self.client, self.conversation, self.clock = api, client, conversation, clock
        self.progress: list[str] = []

    @property
    def call(self) -> Receptionist:
        return self.conversation.call

    async def say(self, text: str) -> Reply:
        return await self.conversation.caller_says(text)

    async def tool(self, name: str, /, **arguments: Any) -> Any:
        return await self.call.run_tool(name, arguments)


async def start_chat(model: Any, api: FakeApi | None = None) -> Chat:
    api = api or FakeApi()
    client = ApiClient("http://api.test", SERVICE_KEY, transport=api.transport(), retry_wait=0)
    clock = Clock(api)
    call = await Receptionist.start(client, UUID(str(api.clinic_id)), monotonic=clock)
    progress: list[str] = []
    conversation = Conversation(call, model, on_progress=progress.append)
    chat = Chat(api, client, conversation, clock)
    chat.progress = progress
    conversation.open()
    return chat


FAILED = ModelError("down")
