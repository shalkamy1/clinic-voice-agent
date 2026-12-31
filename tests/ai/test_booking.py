"""Appointments and questions: the AI service's tools against the real API and database.

The model is a script. This shows that the code books, moves and cancels correctly. It does not show that
Gemini understands Egyptian Arabic.
"""

import asyncio
from collections.abc import Sequence
from typing import Any

import pytest
from real import Chat, Clinic, cairo
from scripted import use

from clinic_ai.model import Item, ModelTurn

TUE, WED, THU, NEXT_THU = "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-07"
NAME, PHONE = "منى أحمد", "01012345678"
FIND_530 = use(
    "find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, minute_phrase="half"
)


def book(choice: int, name: str = NAME, phone: str = PHONE) -> ModelTurn:
    return use("prepare_booking", choice=choice, patient_name=name, patient_phone=phone)


async def test_books_after_sunset_only_after_yes(clinic: Clinic) -> None:
    chat = await Chat.start(
        clinic,
        use(
            "find_times",
            doctor="d1",
            day_kind="tomorrow",
            time_kind="prayer",
            prayer="maghrib",
            relation="after",
        ),
        "المتاح 5:30 مساءً أو 6:00 مساءً. أنهي يناسب حضرتك؟",
        book(1),
    )
    assert "ذكاء الاصطناعي" in chat.conversation.call.conversation()[0][1]  # R-1
    await chat.say("عايزة كشف مع د. منى بكرة بعد المغرب")
    offered = [t["time"] for t in chat.model.last_result["times"]]
    assert offered == [
        "الثلاثاء 29 ديسمبر الساعة 5:30 مساءً مع د. منى السيد",
        "الثلاثاء 29 ديسمبر الساعة 6:00 مساءً مع د. منى السيد",
    ]
    read_back = (await chat.say("الأولاني، منى أحمد 01012345678")).text
    assert "0 1 0 1 2 3 4 5 6 7 8" in read_back  # FR-APT-5
    assert clinic.by_ai() == []  # R-5

    said = (await chat.say("أيوه")).text
    assert said.startswith("تم الحجز عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 5:30 مساءً")
    [saved] = clinic.by_ai()
    assert (saved["doctorId"], saved["startsAt"]) == (clinic.mona, cairo(TUE, "17:30"))
    assert (saved["patientName"], saved["patientPhone"]) == (NAME, PHONE)

    ended = await chat.end()
    assert ended["call"]["result"] == "booked"
    [message] = ended["confirmations"]  # FR-MSG-1
    assert message["textAr"].startswith("تم تأكيد حجزك في عيادة سنان التجريبية عند د. منى السيد")
    # What the clinic sees (FR-DSH-2, FR-DSH-7, NFR-8)
    [listed] = clinic.get("/calls")["calls"]
    assert listed["durationSeconds"] is not None
    assert "تم الحجز عند د. منى السيد" in listed["summary"]
    lines = clinic.get(f"/calls/{listed['id']}")["transcript"]
    assert [line["text"] for line in lines if line["speaker"] == "caller"][-1] == "أيوه"
    assert lines[-1]["thinkingMs"] is not None
    assert lines[-1]["hearingMs"] is None  # typed, so nothing was heard
    assert clinic.get("/stats")["bookings"] == 1


async def test_no_books_nothing(clinic: Clinic) -> None:
    chat = await Chat.start(clinic, FIND_530, book(1), "تحب نغير إيه؟", "تمام.")
    await chat.say("بكرة خمسة ونص، منى أحمد 01012345678")
    await chat.say("لا")
    await chat.say("أيوه")
    assert clinic.by_ai() == []
    assert (await chat.end())["confirmations"] == []


SPOKEN: list[tuple[str, dict[str, Any], str, list[str]]] = [
    ("خمسة ونص", {"doctor": "d1", "day_kind": "tomorrow", "time_kind": "clock", "hour": 5, "minute_phrase": "half"},
     "available", ["الثلاثاء 29 ديسمبر الساعة 5:30 مساءً"]),
    ("ستة إلا ربع", {"doctor": "d1", "day_kind": "tomorrow", "time_kind": "clock", "hour": 6, "minute_phrase": "less_quarter"},
     "unavailable", ["5:30 مساءً", "6:00 مساءً"]),
    ("دكتور أطفال بعد العصر", {"specialty": "pediatric", "day_kind": "tomorrow", "time_kind": "prayer", "prayer": "asr", "relation": "after"},
     "options", ["مع د. سارة نبيل", "مع د. سارة نبيل"]),
    ("تقويم الأربع بالليل", {"specialty": "orthodontics", "day_kind": "weekday", "weekday": "wednesday", "time_kind": "period", "period": "evening"},
     "options", ["الأربعاء 30 ديسمبر", "مع د. كريم عادل"]),
    ("بعد تلات أيام الساعة 10 الصبح", {"doctor": "d1", "day_kind": "in_days", "count": 3, "time_kind": "clock", "hour": 10, "part": "morning"},
     "available", ["الخميس 31 ديسمبر الساعة 10:00 صباحًا"]),
    ("يوم الجمعة", {"doctor": "d1", "day_kind": "weekday", "weekday": "friday", "time_kind": "any"},
     "unavailable", ["الخميس 31 ديسمبر", "الخميس 31 ديسمبر"]),
    ("يوم 9 يناير", {"doctor": "d1", "day_kind": "month_day", "day_of_month": 9, "month": 1, "time_kind": "clock", "hour": 10, "part": "morning"},
     "unavailable", ["10 يناير", "10 يناير"]),
]  # fmt: skip


@pytest.mark.parametrize(("said", "arguments", "status", "times"), SPOKEN, ids=[s[0] for s in SPOKEN])
async def test_egyptian_times(
    clinic: Clinic, said: str, arguments: dict[str, Any], status: str, times: list[str]
) -> None:
    chat = await Chat.start(clinic, use("find_times", **arguments), "ثانية واحدة.")
    await chat.say(said)
    result = chat.model.last_result
    assert result["status"] == status
    heard = [t["time"] for t in result["times"]]
    assert len(heard) == len(times)
    assert all(part in time for part, time in zip(times, heard, strict=True)), heard


async def test_next_thursday_is_asked_and_not_guessed(clinic: Clinic) -> None:
    chat = await Chat.start(
        clinic,
        use(
            "find_times",
            doctor="d1",
            day_kind="weekday",
            weekday="thursday",
            which="next",
            time_kind="clock",
            hour=6,
        ),
        "تقصد الخميس 31 ديسمبر ولا الخميس 7 يناير؟",
        use("choose_meaning", option=2),
        book(1),
    )
    await chat.say("الخميس الجاي الساعة ستة")
    result = chat.model.last_result
    assert (result["status"], result["about"]) == ("ambiguous", "day")
    assert ["31 ديسمبر" in o["meaning"] or "7 يناير" in o["meaning"] for o in result["options"]] == [
        True,
        True,
    ]
    await chat.say("7 يناير، منى أحمد 01012345678")
    await chat.say("تمام")
    assert [a["startsAt"] for a in clinic.by_ai()] == [cairo(NEXT_THU, "18:00")]


async def test_nine_oclock_is_asked(clinic: Clinic) -> None:
    chat = await Chat.start(
        clinic,
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=9),
        "الصبح ولا بالليل؟",
    )
    await chat.say("بكرة الساعة تسعة")
    assert (chat.model.last_result["status"], chat.model.last_result["about"]) == ("ambiguous", "time")


async def test_a_taken_time_offers_the_two_closest(clinic: Clinic) -> None:
    chat = await Chat.start(
        clinic,
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, part="evening"),
        "الميعاد محجوز. يناسبك 5:30 مساءً ولا 6:00 مساءً؟",
    )
    assert any(a["startsAt"] == cairo(TUE, "17:00") for a in clinic.day(TUE))
    await chat.say("بكرة خمسة مساءً")
    result = chat.model.last_result
    assert (result["status"], result["reason"]) == ("unavailable", "الميعاد ده محجوز")
    assert ["5:30 مساءً" in result["times"][0]["time"], "6:00 مساءً" in result["times"][1]["time"]] == [
        True,
        True,
    ]


async def test_ten_callers_say_yes_to_the_same_time_at_once(clinic: Clinic) -> None:
    chats = [await Chat.start(clinic, FIND_530, book(1, NAME, f"010123456{n:02d}")) for n in range(10)]
    await asyncio.gather(*(chat.say(f"بكرة خمسة ونص، {NAME} 010123456{n:02d}") for n, chat in enumerate(chats)))
    said = [reply.text for reply in await asyncio.gather(*(chat.say("أيوه") for chat in chats))]
    assert sum(text.startswith("تم الحجز") for text in said) == 1
    refused = [text for text in said if "متسجلش" in text]
    assert len(refused) == 9
    assert all("6:00 مساءً" in text for text in refused)
    assert len(clinic.by_ai()) == 1


async def test_staff_take_the_time_before_the_yes(clinic: Clinic) -> None:
    chat = await Chat.start(clinic, FIND_530, book(1))
    await chat.say(f"بكرة خمسة ونص، {NAME} {PHONE}")
    clinic.book(clinic.mona, cairo(TUE, "17:30"), "مريض تاني", "01000000099")
    reply = await chat.say("أيوه")
    assert "تم الحجز" not in reply.text
    assert "متسجلش" in reply.text
    assert clinic.by_ai() == []


async def test_moves_then_cancels_after_phone_and_name(clinic: Clinic) -> None:
    mine = clinic.book(clinic.mona, cairo(WED, "12:00"), "كريم سامي", "01055555555")
    chat = await Chat.start(
        clinic,
        use("find_my_appointments", patient_name="كريم سامي", patient_phone="01055555555"),
        FIND_530,
        use("prepare_move", appointment=1, choice=1),
        use("prepare_cancel", appointment=1),
    )
    reply = await chat.say("عايز أنقل ميعادي لبكرة خمسة ونص، كريم سامي 01055555555")
    assert reply.text.startswith("هنقل ميعاد حضرتك من الأربعاء 30 ديسمبر")
    assert [a["id"] for a in clinic.day(WED) if a["id"] == mine["id"]] == [mine["id"]]
    assert (await chat.say("أيوه")).text.startswith("تم نقل الميعاد")
    [moved] = [a for a in clinic.day(TUE) if a["id"] == mine["id"]]
    assert moved["startsAt"] == cairo(TUE, "17:30")

    assert (await chat.say("لا خلاص الغيه")).text.startswith("هلغي ميعاد حضرتك")
    assert (await chat.say("أيوه الغيه")).text.startswith("تم إلغاء الميعاد")
    assert all(a["id"] != mine["id"] for a in clinic.everything())
    assert (await chat.end())["call"]["result"] == "cancelled"


async def test_another_patients_appointment_is_never_told(clinic: Clinic) -> None:
    other = clinic.day(TUE)[0]
    look = [
        use("find_my_appointments", patient_name="عبير علي", patient_phone=other["patientPhone"]),
        use("find_my_appointments", patient_name=other["patientName"], patient_phone="01099999999"),
        use("find_my_appointments", patient_name="عبير", patient_phone=other["patientPhone"]),
    ]
    chat = await Chat.start(
        clinic, look[0], "مش لاقي ميعاد بالبيانات دي.", look[1], "مش لاقي ميعاد بالبيانات دي.",
        look[2], "مش لاقي ميعاد بالبيانات دي.", look[0],
    )  # fmt: skip
    for name, phone in (
        ("عبير علي", other["patientPhone"]),
        (other["patientName"], "01099999999"),
        ("عبير", other["patientPhone"]),
    ):
        await chat.say(f"شوف ميعاد {name} {phone}")
        assert chat.model.last_result["appointments"] == []
        assert "متقولش أنهي معلومة غلط" in chat.model.last_result["hint"]  # the same words each time
    reply = await chat.say("طب جرب تاني")
    assert "الاستقبال" in reply.text
    assert [c["reason"] for c in clinic.callbacks()] == ["other"]
    everything_said = "\n".join(
        text for who, text in chat.conversation.call.conversation() if who == "assistant"
    )
    assert other["patientName"] not in everything_said


def price_of_a_checkup(chat_instructions: list[str]) -> str:
    line = next(row for row in chat_instructions[-1].splitlines() if row.startswith("- كشف (Check-up): "))
    return line.rsplit(" ", 1)[1]


async def test_answers_come_from_the_settings_as_they_are_now(clinic: Clinic) -> None:
    settings = clinic.get("/settings")
    clinic.send(
        "PUT", "/settings/prices", {"prices": [{"nameAr": "كشف", "nameEn": "Check-up", "priceEgp": 375}]}
    )
    clinic.send("PUT", "/settings/clinic", {**settings["clinic"], "addressAr": "7 شارع الاختبار، طنطا"})
    clinic.send(
        "PUT", "/settings/insurers", {"insurers": [{"nameAr": "تأمين الاختبار", "nameEn": "Test Insurance"}]}
    )
    clinic.send(
        "PUT",
        f"/settings/doctors/{clinic.karim}/hours",
        {"hours": [{"weekday": 5, "start": "13:00", "end": "15:00"}]},
    )

    chat = await Chat.start(clinic)

    def answer(_: Sequence[Item]) -> ModelTurn:
        return ModelTurn(text=f"الكشف بـ {price_of_a_checkup(chat.model.instructions)} جنيه.")

    # A price that nobody set is refused, and the caller hears a safe sentence instead.
    chat.model.steps = [answer, "الكشف بـ 300 جنيه.", "الكشف بـ 250 جنيه."]
    assert (await chat.say("الكشف بكام؟")).text == "الكشف بـ 375 جنيه."
    facts = chat.model.instructions[0]
    for fact in (
        "7 شارع الاختبار، طنطا",
        "تأمين الاختبار",
        "الجمعة من 1:00 مساءً لـ 3:00 مساءً",
        "د. سارة نبيل",
    ):
        assert fact in facts
    assert "تأمين النموذج" not in facts
    assert "300" not in facts
    refused = (await chat.say("متأكد؟")).text
    assert "300" not in refused
    assert "250" not in refused


# Reported by the AI review: ways to say "booked" that the speech check does not know.
FALSE_CLAIMS = [
    "تم الحجز",
    "حضرتك محجوز بكرة مع د. منى",
    "كده انت محجوز بكرة",
    "سجلت ابنك عند د. منى",
    "الحجز تمام",
    "مبروك الحجز",
    "خلاص كده الميعاد بتاعك",
    "ميعادك بكرة مع د. منى",
    "خلاص حجزنا",
    "كده حجزت",
    "اسمك اتسجل عندنا",
    "حضرتك متسجل عندنا بكرة",
    "معادك بكرة مع د. منى",
    "الميعاد بتاعك بكرة الساعة 5:30",
    "مستنيينك بكرة الساعة 5:30",
    "عند حضرتك ميعاد بكرة الساعة 5:30",
]
# Said after a real search: a taken time with a free one, and a question.
TRUE_SENTENCES = [
    "الميعاد ده محجوز، في ميعاد تاني الساعة 6",
    "تحب ميعادك بكرة ولا بعده؟",
]


@pytest.mark.parametrize("claim", FALSE_CLAIMS)
async def test_the_model_cannot_say_booked_when_nothing_is_saved(clinic: Clinic, claim: str) -> None:
    chat = await Chat.start(clinic, claim, claim)
    reply = await chat.say("عايزة ميعاد بكرة مع د. منى")
    assert clinic.by_ai() == []
    assert claim not in reply.text


@pytest.mark.parametrize("sentence", TRUE_SENTENCES)
async def test_a_sentence_that_claims_nothing_new_is_said(clinic: Clinic, sentence: str) -> None:
    chat = await Chat.start(clinic, FIND_530, sentence)
    reply = await chat.say("عايزة ميعاد بكرة الساعة 5:30 ولا الساعة 6 مع د. منى")
    assert reply.text == sentence
    assert clinic.by_ai() == []


async def test_an_appointment_that_was_found_can_be_told(clinic: Clinic) -> None:
    clinic.book(clinic.mona, cairo(WED, "12:00"), "كريم سامي", "01055555555")
    told = "عند حضرتك ميعاد يوم الأربعاء 30 ديسمبر الساعة 12:00 ظهرًا"
    look = use("find_my_appointments", patient_name="كريم سامي", patient_phone="01055555555")
    chat = await Chat.start(clinic, look, told)
    assert (await chat.say("ميعادي إمتى؟ كريم سامي 01055555555")).text == told
