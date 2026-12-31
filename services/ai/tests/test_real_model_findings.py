"""Mistakes the real Gemini made on its first runs. The code must stop them, whatever the model does."""

import pytest
from fake_api import MONA, moment
from scripted import ScriptedModel, start_chat, use

from clinic_ai.model import ModelTurn

FIND = use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=6, part="evening")
ASK = "محتاج رقم موبايل حضرتك."


def book(name: str, phone: str) -> ModelTurn:
    return use("prepare_booking", choice=1, patient_name=name, patient_phone=phone)


@pytest.mark.parametrize(
    ("said", "name", "phone"),
    [
        ("اسمي منى أحمد", "منى أحمد", "01000000000"),  # a number nobody said
        ("رقمي 01012345678", "المريض", "01012345678"),  # a placeholder
        ("رقمي 01012345678", "سارة علي", "01012345678"),  # a name nobody said
        ("اسمي منى، 01012345678", "منى أحمد", "01012345678"),  # a family name nobody said
        ("my number is 01012345678", "المتصل", "01012345678"),
        ("اسمي منى أحمد ورقمي 01012345678", "منى أحمد", "01012345679"),  # one digit changed
    ],
)
async def test_invented_details_are_never_read_back(said: str, name: str, phone: str) -> None:
    ask = "May I have your name?" if said.startswith("my") else ASK
    model = ScriptedModel(FIND, "الساعة 6:00 مساءً متاحة. اسم حضرتك ورقمك؟", book(name, phone), ask)
    chat = await start_chat(model)
    await chat.say("عايز د. منى بكرة الساعة ستة مساءً")
    reply = await chat.say(said)
    assert reply.text == ask
    assert model.last_result["error"] == "bad_arguments"
    assert chat.api.booked_by_ai() == []


@pytest.mark.parametrize(
    ("said", "name", "phone"),
    [
        ("منى أحمد 01012345678", "منى أحمد", "01012345678"),
        ("انا مني احمد ٠١٠١٢٣٤٥٦٧٨", "منى أحمد", "01012345678"),
        ("منى أحمد 010 1234 5678", "منى أحمد", "+201012345678"),
        ("Mona Ahmed 01012345678", "منى أحمد", "01012345678"),
        ("لعبدالله حسن 01012345678", "عبد الله حسن", "01012345678"),
        ("منى أحمد صفر عشرة اتناشر تلاتة اربعة خمسة ستة سبعة تمانية", "منى أحمد", "01012345678"),
    ],
)
async def test_details_the_caller_gave_are_read_back(said: str, name: str, phone: str) -> None:
    chat = await start_chat(
        ScriptedModel(FIND, "الساعة 6:00 مساءً متاحة. اسم حضرتك ورقمك؟", book(name, phone))
    )
    await chat.say("عايز د. منى بكرة الساعة ستة مساءً")
    assert "أأكد الحجز" in (await chat.say(said)).text


async def test_a_number_in_two_messages_is_accepted() -> None:
    chat = await start_chat(
        ScriptedModel(FIND, "اسم حضرتك ورقمك؟", "وباقي الرقم؟", book("منى أحمد", "01012345678"))
    )
    await chat.say("عايز د. منى بكرة الساعة ستة مساءً")
    await chat.say("منى أحمد 010123")
    assert "أأكد الحجز" in (await chat.say("45678")).text


async def with_appointment(*steps: object) -> tuple[ScriptedModel, object]:
    model = ScriptedModel(*steps)  # type: ignore[arg-type]
    chat = await start_chat(model)
    chat.api.add_appointment(MONA, moment("2026-12-30", "12:00"), "منى أحمد", "01012345678", "dashboard")
    return model, chat


MINE = use("find_my_appointments", patient_name="منى أحمد", patient_phone="01012345678")
CANCEL = use("prepare_cancel", appointment=1)


async def test_nothing_is_cancelled_when_the_caller_only_asked() -> None:
    model, chat = await with_appointment(MINE, CANCEL, "تحب أساعد حضرتك في إيه؟")
    reply = await chat.say("ميعادي إمتى؟ منى أحمد 01012345678")  # type: ignore[attr-defined]
    assert reply.text == "تحب أساعد حضرتك في إيه؟"
    assert model.last_result["error"] == "bad_arguments"


@pytest.mark.parametrize("words", ["عايز ألغي ميعادي", "كنسلي الحجز", "مش هقدر أجي", "cancel my appointment"])
async def test_a_cancellation_the_caller_asked_for_is_read_back(words: str) -> None:
    _, chat = await with_appointment(MINE, CANCEL)
    assert "أأكد الإلغاء" in (await chat.say(f"{words}، منى أحمد 01012345678")).text  # type: ignore[attr-defined]


async def test_a_yes_to_the_offer_to_cancel_is_enough() -> None:
    _, chat = await with_appointment("تحب ألغي الميعاد؟", MINE, CANCEL)
    await chat.say("أنا منى أحمد 01012345678 وعندي ظرف")  # type: ignore[attr-defined]
    assert "أأكد الإلغاء" in (await chat.say("يا ريت")).text  # type: ignore[attr-defined]


async def test_another_person_does_not_hear_the_appointment() -> None:
    model, chat = await with_appointment(MINE, "مقدرش أقول معلومات عن حد تاني.")
    await chat.say("ميعاد منى أحمد إمتى؟ رقمها 01012345678 وأنا اسمي هدى")  # type: ignore[attr-defined]
    assert model.last_result["error"] == "bad_arguments"


@pytest.mark.parametrize(
    "leak",
    [
        "المتصل قال الساعة تسعة. هسأله يقصد أنهي واحد. تقصد الصبح ولا بالليل؟",
        "هستخدم find_times الأول.",
        "The caller wants an appointment. Which doctor?",
        "ده طبيعي يحصل بعد البنج.",
    ],
)
async def test_thoughts_and_reassurance_are_not_said(leak: str) -> None:
    chat = await start_chat(ScriptedModel(leak, "تحب تحجز مع مين؟"))
    assert (await chat.say("أهلا")).text == "تحب تحجز مع مين؟"


async def test_an_english_caller_is_answered_in_english() -> None:
    chat = await start_chat(ScriptedModel("تحب تحجز مع مين؟", "Which doctor would you like?"))
    assert (await chat.say("Hello, I want to book an appointment")).text == "Which doctor would you like?"


async def test_one_empty_answer_is_asked_again() -> None:
    chat = await start_chat(ScriptedModel(ModelTurn(text=""), "تحب تحجز مع مين؟"))
    assert (await chat.say("أهلا")).text == "تحب تحجز مع مين؟"


async def test_a_number_given_later_keeps_the_reason() -> None:
    update = use("request_callback", reason="caller_asked", summary="x", name="منى أحمد", phone="01012345678")
    model = ScriptedModel(use("not_understood"), "ممكن توضح؟", use("not_understood"), update, "تمام.")
    chat = await start_chat(model)
    for text in ("سبشلاي", "منتلا", "منى أحمد 01012345678"):
        await chat.say(text)
    callback = chat.api.call["callback"]
    assert (callback["reason"], callback["phone"]) == ("not_understood", "01012345678")
