"""Drives one typed call: caller message in, one reply out. Knows the model only by its interface."""

import asyncio
import time
from collections.abc import Callable

from .model import AssistantSaid, CallerSaid, Item, Model, ModelError, ToolCall, ToolResult
from .phrases import phrase
from .receptionist import EndReason, Json, Receptionist, Reply
from .summary import summary_note

MODEL_SECONDS = 20.0
MAX_STEPS = 6
_CHECKING_TOOLS = {"find_times", "choose_meaning", "find_my_appointments"}


class Conversation:
    def __init__(
        self, call: Receptionist, model: Model, *, on_progress: Callable[[str], None] = lambda text: None
    ) -> None:
        self.call = call
        self._model = model
        self._history: list[Item] = []
        self.on_progress = on_progress

    def open(self) -> str:
        text = self.call.greeting()
        self._record(text, None)
        return text

    async def caller_says(self, text: str, *, before_reply: bool = False) -> Reply:
        """`before_reply`: this was typed before the caller could see the last thing said to them."""
        started = time.perf_counter()
        self._history.append(CallerSaid(text))
        reply = await self.call.hear(text, before_reply=before_reply)
        if reply is None:
            reply = await self._answer()
        self.call.end_turn()
        self._record(reply.text, round((time.perf_counter() - started) * 1000))
        return reply

    def say(self, name: str) -> str:
        """A fixed sentence outside a turn, such as after a silence."""
        text = phrase(name, self.call.language)
        self._record(text, None)
        return text

    async def finish(self, reason: EndReason) -> Json:
        return await self.call.finish(reason, await summary_note(self._model, self.call))

    def _record(self, text: str, thinking_ms: int | None) -> None:
        self._history.append(AssistantSaid(text))
        self.call.spoken(text, thinking_ms)

    async def _answer(self) -> Reply:
        correction: str | None = None
        told_to_wait = False
        for _ in range(MAX_STEPS):
            if self.call.seconds_left() <= 0:
                return Reply(phrase("bye_time", self.call.language), end="time_limit")
            try:
                async with asyncio.timeout(min(MODEL_SECONDS, self.call.seconds_left())):
                    turn = await self._model.reply(
                        instructions=self.call.instructions(correction),
                        history=self._history,
                        tools=self.call.tools,
                    )
            except (ModelError, TimeoutError):
                if self.call.seconds_left() <= 0:
                    return Reply(phrase("bye_time", self.call.language), end="time_limit")
                return await self.call.model_failed()
            if turn.calls:
                # Text next to a tool call is not said: the result is not known yet.
                self._history.append(turn)
                if not told_to_wait and any(c.name in _CHECKING_TOOLS for c in turn.calls):
                    told_to_wait = True
                    self._say_meanwhile()
                reply = await self._run(list(turn.calls))
                if reply:
                    return reply
                continue
            if not turn.text:
                if correction is not None:
                    return await self.call.model_failed()
                correction = "ردك كان فاضي."
                continue
            problem = self.call.check_speech(turn.text)
            if problem is None:
                return Reply(turn.text)
            if correction is not None:
                return Reply(self.call.fallback(turn.text))
            correction = problem
        return Reply(self.call.fallback())

    def _say_meanwhile(self) -> None:
        text = phrase("checking", self.call.language)
        self.call.spoken(text)
        self.on_progress(text)

    async def _run(self, calls: list[ToolCall]) -> Reply | None:
        """Run the tools in order. After one that replies to the caller, the rest are not run."""
        reply: Reply | None = None
        for call in calls:
            if reply:
                self._history.append(ToolResult(call, {"error": "not_run"}))
                continue
            outcome = await self.call.run_tool(call.name, call.arguments)
            self._history.append(ToolResult(call, outcome.result))
            reply = outcome.reply
        return reply
