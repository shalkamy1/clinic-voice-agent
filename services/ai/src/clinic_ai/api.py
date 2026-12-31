"""The only way to the clinic's data: the /v1/ai part of docs/openapi.yaml."""

import asyncio
from typing import Any
from uuid import UUID

import httpx

Json = dict[str, Any]

# Section 7: after a timeout or a 5xx, the same request may be sent up to twice more.
MAX_RETRIES = 2
RETRY_WAIT_SECONDS = 0.3
TIMEOUT_SECONDS = 5.0


class ApiError(Exception):
    """The API answered with an error from the contract."""

    def __init__(self, status: int, code: str, message: str, details: Json | None = None) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.details: Json = details or {}


class ApiUnavailable(Exception):
    """No usable answer. A write may or may not have been saved."""


class ApiClient:
    def __init__(
        self,
        base_url: str,
        service_key: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        retry_wait: float = RETRY_WAIT_SECONDS,
    ) -> None:
        self._http = httpx.AsyncClient(
            base_url=base_url,
            headers={"Authorization": f"Bearer {service_key}"},
            timeout=TIMEOUT_SECONDS,
            transport=transport,
        )
        self._retry_wait = retry_wait

    async def close(self) -> None:
        await self._http.aclose()

    async def start_call(self, call_id: UUID, clinic_id: UUID, account_id: UUID | None = None) -> Json:
        body = {"clinicId": str(clinic_id)} | ({"accountId": str(account_id)} if account_id else {})
        return await self._send("PUT", f"/v1/ai/calls/{call_id}", body)

    async def find_times(self, call_id: UUID, body: Json) -> Json:
        return await self._send("POST", f"/v1/ai/calls/{call_id}/availability", body)

    async def search_appointments(self, call_id: UUID, *, phone: str, name: str) -> list[Json]:
        body = {"phone": phone, "name": name}
        answer = await self._send("POST", f"/v1/ai/calls/{call_id}/appointments/search", body)
        appointments: list[Json] = answer["appointments"]
        return appointments

    async def propose(self, call_id: UUID, body: Json) -> Json:
        return await self._send("POST", f"/v1/ai/calls/{call_id}/proposals", body)

    async def confirm(self, call_id: UUID, proposal_id: str, *, turn: int, said: str) -> Json:
        path = f"/v1/ai/calls/{call_id}/proposals/{proposal_id}/confirm"
        return await self._send("POST", path, {"callerTurn": turn, "callerSaid": said})

    async def hand_over(self, call_id: UUID, body: Json, *, retries: int = MAX_RETRIES) -> Json:
        return await self._send("PUT", f"/v1/ai/calls/{call_id}/callback", body, retries=retries)

    async def end_call(self, call_id: UUID, body: Json) -> Json:
        return await self._send("POST", f"/v1/ai/calls/{call_id}/end", body)

    async def _send(self, method: str, path: str, body: Json, *, retries: int = MAX_RETRIES) -> Json:
        problem = ""
        for attempt in range(retries + 1):
            if attempt:
                await asyncio.sleep(self._retry_wait * attempt)
            try:
                response = await self._http.request(method, path, json=body)
            except httpx.TransportError as error:  # includes timeouts
                problem = type(error).__name__
                continue
            if response.status_code >= 500:
                problem = f"HTTP {response.status_code}"
                continue
            return _read(response)
        raise ApiUnavailable(f"{method} {path}: {problem}")


def _read(response: httpx.Response) -> Json:
    try:
        data = response.json()
        if response.is_success and isinstance(data, dict):
            return data
        error = data["error"]
        raise ApiError(response.status_code, error["code"], error["message"], error.get("details"))
    except (ValueError, KeyError, TypeError) as error:
        raise ApiUnavailable(f"HTTP {response.status_code} with an unexpected body") from error
