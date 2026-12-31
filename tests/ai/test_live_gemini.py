"""The real Gemini model with the real API and database. Skipped without GOOGLE_API_KEY.

Put the key in services/ai/.env, then: npm test -- --only=ai
"""

import os

import pytest
from real import API_URL, KEY, Clinic, cairo

from clinic_ai.api import ApiClient
from clinic_ai.config import BACKUP_GEMINI_MODEL, DEFAULT_GEMINI_MODEL, load_env_file
from clinic_ai.conversation import Conversation
from clinic_ai.receptionist import Receptionist

ours = {name: os.environ.get(name) for name in ("API_URL", "AI_SERVICE_KEY")}
load_env_file()  # values already in the environment win, so the test API stays the one that is used
assert ours == {name: os.environ.get(name) for name in ours} or not KEY
GOOGLE_KEY = os.environ.get("GOOGLE_API_KEY", "").strip()


@pytest.mark.live
@pytest.mark.skipif(not GOOGLE_KEY, reason="GOOGLE_API_KEY is empty, so the real model was NOT run")
async def test_gemini_books_through_the_real_api(clinic: Clinic) -> None:
    from clinic_ai.gemini import GeminiModel

    first = os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL
    model = GeminiModel(GOOGLE_KEY, first, BACKUP_GEMINI_MODEL)
    api = ApiClient(API_URL, KEY)
    conversation = Conversation(await Receptionist.start(api, clinic.id), model)
    conversation.open()
    heard = ""
    answers = [
        "عايز كشف مع د. منى بكرة الساعة خمسة ونص مساءً",
        "منى أحمد 01012345678",
        "أيوه مناسب، منى أحمد 01012345678",
    ]
    for _ in range(8):
        heard = (
            await conversation.caller_says(
                "أيوه" if "أأكد" in heard else answers.pop(0) if answers else "أيوه"
            )
        ).text
        if "تم الحجز" in heard:
            break
    await conversation.finish("completed")
    await model.close()
    await api.close()
    [saved] = clinic.by_ai()
    assert (saved["doctorId"], saved["startsAt"]) == (clinic.mona, cairo("2026-12-29", "17:30"))
