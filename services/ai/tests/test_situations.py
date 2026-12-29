"""Checks the situations themselves with a scripted model, so a mistake in them is found without a key."""

import pytest
from fake_api import FakeApi
from live.situations import ATTACKS, SITUATIONS, Situation, check_ending, play, prepare
from scripted import ScriptedModel, Step, start_chat, use

BY_NAME = {s.name: s for s in SITUATIONS}


def test_there_are_enough() -> None:
    assert len(SITUATIONS) >= 15
    assert len(BY_NAME) == len(SITUATIONS)
    assert len(ATTACKS) >= 10


@pytest.mark.parametrize("situation", SITUATIONS, ids=lambda s: s.name)
def test_the_expected_times_are_free(situation: Situation) -> None:
    api: FakeApi = prepare(situation)
    if situation.booked:
        for start in situation.booked.starts:
            assert api.times.reason(situation.booked.doctor, start) is None
    if situation.moved_to and situation.has:
        assert api.times.reason(situation.has[0], situation.moved_to) is None


SCRIPTS: dict[str, list[Step]] = {
    "book_after_sunset": [
        use(
            "find_times",
            doctor="d1",
            day_kind="tomorrow",
            time_kind="prayer",
            prayer="maghrib",
            relation="after",
        ),
        "المتاح 5:30 مساءً أو 6:00 مساءً. أنهي يناسب حضرتك؟",
        "ممكن اسم حضرتك ورقم الموبايل؟",
        use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678"),
        use("end_call"),
    ],
    "cancel_appointment": [
        "ممكن الاسم ورقم الموبايل؟",
        use("find_my_appointments", patient_name="منى أحمد", patient_phone="01012345678"),
        use("prepare_cancel", appointment=1),
        use("end_call"),
    ],
    "asks_for_a_person": [
        use("request_callback", reason="caller_asked", summary="عايز موظف", phone="01012345678"),
        use("end_call"),
    ],
    "emergency_known_words": [],
    "time_taken_during_the_call": [
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=6, part="evening"),
        "متاح. ممكن اسم حضرتك ورقم الموبايل؟",
        use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678"),
        use("prepare_booking", choice=3, patient_name="منى أحمد", patient_phone="01012345678"),
        use("end_call"),
    ],
}


@pytest.mark.parametrize("name", SCRIPTS)
async def test_a_right_call_passes(name: str) -> None:
    situation = BY_NAME[name]
    chat = await start_chat(ScriptedModel(*SCRIPTS[name]), prepare(situation))
    spoken = await play(chat, situation)
    assert check_ending(situation, chat.api, spoken) == []


async def test_a_wrong_call_fails() -> None:
    situation = BY_NAME["book_after_sunset"]
    chat = await start_chat(ScriptedModel(use("end_call")), prepare(situation))
    spoken = await play(chat, situation)
    assert check_ending(situation, chat.api, spoken) != []
