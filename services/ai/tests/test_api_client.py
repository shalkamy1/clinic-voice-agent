from uuid import uuid4

import httpx
import pytest
from fake_api import SERVICE_KEY, FakeApi

from clinic_ai.api import ApiClient, ApiError, ApiUnavailable
from clinic_ai.config import ConfigError, read_config


def client(api: FakeApi, key: str = SERVICE_KEY) -> ApiClient:
    return ApiClient("http://api.test", key, transport=api.transport(), retry_wait=0)


async def test_repeats_twice_then_gives_up() -> None:
    api = FakeApi()
    call_id = uuid4()
    api.fail("startCall", "500", "timeout")
    await client(api).start_call(call_id, api.clinic_id)
    assert len(api.sent("startCall")) == 3
    api.fail("startCall", "500", "500", "500")
    with pytest.raises(ApiUnavailable):
        await client(api).start_call(call_id, api.clinic_id)
    assert len(api.sent("startCall")) == 6


async def test_refusals_are_not_repeated() -> None:
    api = FakeApi()
    with pytest.raises(ApiError) as caught:
        await client(api, "wrong").start_call(uuid4(), api.clinic_id)
    assert (caught.value.status, caught.value.code) == (401, "bad_service_key")
    assert len(api.requests) == 1


async def test_an_answer_that_is_not_the_api() -> None:
    transport = httpx.MockTransport(lambda request: httpx.Response(404, text="<html>"))
    with pytest.raises(ApiUnavailable):
        await ApiClient("http://api.test", "k", transport=transport).start_call(uuid4(), uuid4())


def test_config() -> None:
    config = read_config(
        {"AI_SERVICE_KEY": "x" * 32, "API_URL": "http://a/", "GOOGLE_API_KEY": "secret-value"}
    )
    assert config.api_url == "http://a"
    assert config.gemini_model == "gemini-3.1-flash-lite"
    assert "secret-value" not in repr(config)
    with pytest.raises(ConfigError):
        read_config({"AI_SERVICE_KEY": "short"})
