"""The real AI service code against the real API: only the language model is a script.

Every request and answer of the AI service is checked against docs/openapi.yaml on the way.
"""

import json
import os
import re
from datetime import datetime
from typing import Any
from uuid import UUID

import httpx
from contract import check_answer, request_problems
from scripted import ScriptedModel, Step

from clinic_ai.api import ApiClient
from clinic_ai.conversation import Conversation
from clinic_ai.receptionist import EndReason, Receptionist, Reply

Json = dict[str, Any]
API_URL = os.environ.get("API_URL", "http://localhost:3101")
KEY = os.environ.get("AI_SERVICE_KEY", "")


class CheckedTransport(httpx.AsyncBaseTransport):
    def __init__(self) -> None:
        self._real = httpx.AsyncHTTPTransport()
        self.sent: list[tuple[str, str, Json, int]] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        path = request.url.path
        assert request_problems(request.method, path, body) == []
        response = await self._real.handle_async_request(request)
        await response.aread()
        check_answer(request.method, path, response.status_code, response.json())
        self.sent.append((request.method, path, body, response.status_code))
        return response

    async def aclose(self) -> None:
        await self._real.aclose()


class Clinic:
    """A visitor with their own clinic copy, as the dashboard sees it."""

    def __init__(self) -> None:
        self._http = httpx.Client(base_url=API_URL, timeout=10)
        started = self._http.post("/v1/session")
        assert started.status_code == 201, started.text
        self.id = UUID(started.json()["clinicId"])
        self.doctors = {
            row["doctor"]["nameAr"]: row["doctor"]["id"] for row in self.get("/settings")["doctors"]
        }
        self.mona, self.karim, self.sara = self.doctors.values()

    def close(self) -> None:
        self._http.close()

    def get(self, path: str) -> Json:
        answer = self._http.get(f"/v1{path}")
        assert answer.status_code == 200, answer.text
        data: Json = answer.json()
        return data

    def send(self, method: str, path: str, body: Json | None = None) -> Json:
        answer = self._http.request(method, f"/v1{path}", json=body)
        assert answer.is_success, answer.text
        data: Json = answer.json()
        return data

    def book(self, doctor: str, starts_at: str, name: str, phone: str) -> Json:
        body = {"doctorId": doctor, "startsAt": starts_at, "patientName": name, "patientPhone": phone}
        return self.send("POST", "/appointments", body)

    def day(self, date: str) -> list[Json]:
        return [a for d in self.get(f"/schedule?date={date}")["doctors"] for a in d["appointments"]]

    def everything(self) -> list[Json]:
        """All appointments that the made-up data or a test could have touched."""
        dates = [f"2026-12-{d}" for d in (28, 29, 30, 31)] + ["2027-01-02", "2027-01-03", "2027-01-07"]
        return [a for date in dates for a in self.day(date)]

    def by_ai(self) -> list[Json]:
        return [a for a in self.everything() if a["source"] == "ai"]

    def callbacks(self) -> list[Json]:
        rows: list[Json] = self.get("/callbacks")["callbacks"]
        return rows


class Chat:
    def __init__(self, conversation: Conversation, model: ScriptedModel, transport: CheckedTransport) -> None:
        self.conversation, self.model, self.transport = conversation, model, transport

    @classmethod
    async def start(cls, clinic: Clinic, *steps: Step) -> "Chat":
        transport = CheckedTransport()
        api = ApiClient(API_URL, KEY, transport=transport)
        model = ScriptedModel(*steps)
        conversation = Conversation(await Receptionist.start(api, clinic.id), model)
        conversation.open()
        return cls(conversation, model, transport)

    async def say(self, text: str) -> Reply:
        return await self.conversation.caller_says(text)

    async def end(self, reason: EndReason = "completed") -> Json:
        return await self.conversation.finish(reason)

    def paths(self, ending: str) -> list[Json]:
        return [body for _, path, body, _ in self.transport.sent if re.search(ending, path)]


def cairo(date: str, time: str) -> str:
    """Winter dates only."""
    return datetime.fromisoformat(f"{date}T{time}:00+02:00").isoformat()
