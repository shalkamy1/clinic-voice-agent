"""Whole conversations with a scripted model and the fake API."""

import pytest
from fake_api import KARIM, MONA, FakeApi, moment
from fake_times import CAIRO
from scripted import FAILED, Chat, ScriptedModel, Step, start_chat, use

from clinic_ai.model import CallerSaid, ModelTurn, ToolCall

FIND_530 = use(
    "find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, minute_phrase="half"
)
BOOK_1 = use("prepare_booking", choice=1, patient_name="منى أحمد", patient_phone="01012345678")
TUESDAY = moment("2026-12-29", "17:30")


async def ready_to_confirm(*more: Step) -> Chat:
    """The caller has just heard the read-back for Tuesday 17:30."""
    chat = await start_chat(ScriptedModel(FIND_530, BOOK_1, *more))
    reply = await chat.say("عايز د. منى بكرة خمسة ونص، منى أحمد 01012345678")
    assert reply.text.endswith("أأكد الحجز؟")
    return chat


def model_of(chat: Chat) -> ScriptedModel:
    model = chat.conversation._model
    assert isinstance(model, ScriptedModel)
    return model


# --- Booking ---


async def test_first_line_says_it_is_an_ai() -> None:
    chat = await start_chat(ScriptedModel())
    speaker, text = chat.call.conversation()[0]
    assert speaker == "assistant"
    assert "ذكاء الاصطناعي" in text.split(".")[1]


async def test_books_only_after_yes_and_says_so_itself() -> None:
    chat = await ready_to_confirm()
    assert chat.api.booked_by_ai() == []
    read_back = chat.call.conversation()[-1][1]
    assert "0 1 0 1 2 3 4 5 6 7 8" in read_back  # digit by digit, FR-APT-5
    assert "5:30 مساءً" in read_back

    reply = await chat.say("أيوه")  # the script is empty, so the model was not asked
    assert reply.text.startswith("تم الحجز عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 5:30 مساءً")
    [saved] = chat.api.booked_by_ai()
    assert (saved["doctorId"], saved["startsAt"]) == (MONA.id, TUESDAY.isoformat())
    assert (saved["patientName"], saved["patientPhone"]) == ("منى أحمد", "01012345678")
    assert chat.api.sent("confirmProposal") == [{"callerTurn": 2, "callerSaid": "أيوه"}]
    assert chat.api.sent("propose")[0]["callerTurn"] == 1

    ended = await chat.conversation.finish("completed")
    assert ended["call"]["result"] == "booked"
    assert "تم الحجز عند د. منى السيد" in ended["call"]["summary"]
    assert len(ended["confirmations"]) == 1


async def test_said_is_the_callers_words_not_the_models() -> None:
    chat = await start_chat(ScriptedModel(FIND_530, "الميعاد متاح. ممكن اسم حضرتك؟"))
    await chat.say("بكرة خمسة ونص مع دكتورة منى")
    assert chat.api.sent("findTimes")[0]["when"]["said"] == "بكرة خمسة ونص مع دكتورة منى"
    assert chat.progress == ["ثانية واحدة أشوف لحضرتك."]


async def test_no_after_the_read_back_books_nothing_even_if_yes_comes_later() -> None:
    chat = await ready_to_confirm("تحب نغير إيه؟", "تحب ميعاد تاني؟")
    await chat.say("لا")
    await chat.say("أيوه")
    assert chat.api.booked_by_ai() == []
    assert chat.api.sent("confirmProposal") == []


async def test_a_question_after_the_read_back_needs_a_new_read_back() -> None:
    chat = await ready_to_confirm("الكشف بـ 300 جنيه.", use("read_back_again"))
    await chat.say("هو الكشف بكام؟")
    reply = await chat.say("تمام")  # yes to the price, not to the booking
    assert chat.api.booked_by_ai() == []
    assert reply.text.endswith("أأكد الحجز؟")
    await chat.say("أيوه")
    assert len(chat.api.booked_by_ai()) == 1


async def test_a_question_is_answered_before_the_details_are_read_again() -> None:
    chat = await ready_to_confirm(use("read_back_again"), "الكشف بـ 300 جنيه. لسه عايز الميعاد؟")
    reply = await chat.say("ثانية واحدة، هو الكشف بكام الأول؟")
    assert model_of(chat).last_result["status"] == "answer_first"
    assert reply.text.startswith("الكشف بـ 300 جنيه")


@pytest.mark.parametrize(
    "asked",
    [
        "سعر الكشف 300 جنيه. أأكد الحجز لحضرتك؟",
        "الكشف بـ 300 جنيه. أرجع أكد لحضرتك تفاصيل الحجز؟",
        "الكشف بـ 300 جنيه. لسه عايز الميعاد؟",
    ],
)
async def test_yes_to_the_models_own_question_reads_the_details_and_books_after_the_next_yes(
    asked: str,
) -> None:
    chat = await ready_to_confirm(asked)
    await chat.say("هو الكشف بكام؟")
    reply = await chat.say("أيوه، أكد")  # the script is empty, so the model was not asked
    assert reply.text.endswith("أأكد الحجز؟")
    assert chat.api.booked_by_ai() == []
    await chat.say("أيوه")
    assert len(chat.api.booked_by_ai()) == 1


async def test_the_details_are_read_again_when_that_is_the_question() -> None:
    chat = await ready_to_confirm(use("read_back_again"), use("read_back_again"))
    reply = await chat.say("ممكن تقول التفاصيل تاني؟")
    assert reply.text.endswith("أأكد الحجز؟")


async def test_change_of_mind_books_only_the_new_time() -> None:
    chat = await ready_to_confirm(
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=6, part="evening"),
        use("prepare_booking", choice=2, patient_name="منى أحمد", patient_phone="01012345678"),
    )
    reply = await chat.say("أيوه بس خليها ستة مساءً")
    assert "6:00 مساءً" in reply.text
    await chat.say("تمام")
    [saved] = chat.api.booked_by_ai()
    assert saved["startsAt"] == moment("2026-12-29", "18:00").isoformat()


async def test_ambiguous_day_is_asked_and_the_api_words_go_back_unchanged() -> None:
    model = ScriptedModel(
        use("find_times", specialty="general", day_kind="weekday", weekday="thursday", which="next", time_kind="clock", hour=6),
        "حضرتك تقصد الخميس 31 ديسمبر ولا الخميس 7 يناير؟",
        use("choose_meaning", option=2),
        "متاح. ممكن الاسم؟",
    )  # fmt: skip
    chat = await start_chat(model)
    await chat.say("الخميس الجاي الساعة ستة")
    assert [o["option"] for o in model.last_result["options"]] == [1, 2]
    await chat.say("اللي بعده")
    first, second = chat.api.sent("findTimes")
    assert second["when"]["day"] == {"kind": "exact_date", "date": "2027-01-07"}
    assert second["when"]["said"] == first["when"]["said"]
    assert model.last_result["status"] == "available"


async def test_the_model_cannot_choose_a_meaning_before_the_caller_answers() -> None:
    model = ScriptedModel(
        use("find_times", specialty="general", day_kind="weekday", weekday="thursday", which="next", time_kind="clock", hour=6),
        use("choose_meaning", option=1),
        "حضرتك تقصد الخميس 31 ديسمبر ولا الخميس 7 يناير؟",
    )  # fmt: skip
    chat = await start_chat(model)
    reply = await chat.say("الخميس الجاي ستة")
    assert "31 ديسمبر" in reply.text
    assert model.last_result["error"] == "bad_arguments"
    assert len(chat.api.sent("findTimes")) == 1


async def test_taken_time_offers_two_others() -> None:
    model = ScriptedModel(
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5),
        "الميعاد ده محجوز. يناسبك 5:30 مساءً ولا 6:00 مساءً؟",
    )
    chat = await start_chat(model)
    await chat.say("بكرة الساعة خمسة")
    assert model.last_result["reason"] == "الميعاد ده محجوز"
    assert [t["choice"] for t in model.last_result["times"]] == [1, 2]


async def test_time_taken_between_read_back_and_yes() -> None:
    chat = await ready_to_confirm()
    chat.api.add_appointment(MONA, TUESDAY, "حد تاني", "01000000099", "dashboard")
    reply = await chat.say("أيوه")
    assert "متسجلش" in reply.text
    assert "6:00 مساءً" in reply.text
    assert chat.api.booked_by_ai() == []
    assert "choice 2:" in chat.call.instructions()  # the model can use the new offers


async def test_expired_proposal_is_read_back_again() -> None:
    chat = await start_chat(ScriptedModel(FIND_530, BOOK_1), FakeApi(call_seconds=3000))
    await chat.say("بكرة خمسة ونص، منى أحمد 01012345678")
    chat.clock.move(301)
    reply = await chat.say("أيوه")
    assert reply.text.endswith("أأكد الحجز؟")
    assert chat.api.booked_by_ai() == []
    await chat.say("أيوه")
    assert len(chat.api.booked_by_ai()) == 1


async def test_two_bookings_in_one_call() -> None:
    chat = await ready_to_confirm(
        use("find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=6, part="evening"),
        use("prepare_booking", choice=2, patient_name="علي أحمد", patient_phone="01012345678"),
    )
    await chat.say("أيوه")
    await chat.say("وابني كمان الساعة ستة، علي أحمد")
    await chat.say("أيوه")
    ended = await chat.conversation.finish("completed")
    assert len(ended["confirmations"]) == 2


# --- Moving and cancelling ---


async def test_cancel_after_matching_phone_and_name() -> None:
    api = FakeApi()
    mine = api.add_appointment(MONA, moment("2026-12-30", "12:00"), "كريم سامي", "01055555555", "dashboard")
    model = ScriptedModel(
        use("find_my_appointments", patient_name="كريم سامي", patient_phone="01055555555"),
        use("prepare_cancel", appointment=1),
    )
    chat = await start_chat(model, api)
    reply = await chat.say("عايز ألغي ميعادي، كريم سامي 01055555555")
    assert reply.text.startswith("هلغي ميعاد حضرتك")
    assert mine["status"] == "booked"
    reply = await chat.say("أيوه الغيه")
    assert mine["status"] == "cancelled"
    assert reply.text.startswith("تم إلغاء الميعاد")
    assert (await chat.conversation.finish("completed"))["call"]["result"] == "cancelled"


async def test_move_an_appointment() -> None:
    api = FakeApi()
    mine = api.add_appointment(MONA, moment("2026-12-30", "12:00"), "كريم سامي", "01055555555", "dashboard")
    chat = await start_chat(
        ScriptedModel(
            use("find_my_appointments", patient_name="كريم", patient_phone="01055555555"),
            FIND_530,
            use("prepare_move", appointment=1, choice=1),
        ),
        api,
    )
    await chat.say("عايز أنقل ميعادي لبكرة خمسة ونص. كريم 01055555555")
    await chat.say("موافق")
    assert mine["startsAt"] == TUESDAY.isoformat()
    assert (await chat.conversation.finish("completed"))["call"]["result"] == "rescheduled"


@pytest.mark.parametrize("answer", ["غير موافق", "غير صحيح", "طيب غيره"])
async def test_a_refused_move_changes_nothing(answer: str) -> None:
    api = FakeApi()
    start = moment("2026-12-30", "12:00")
    mine = api.add_appointment(MONA, start, "كريم سامي", "01055555555", "dashboard")
    model = ScriptedModel(
        use("find_my_appointments", patient_name="كريم", patient_phone="01055555555"),
        FIND_530,
        use("prepare_move", appointment=1, choice=1),
        "تحب ميعاد تاني؟",
    )
    chat = await start_chat(model, api)
    assert (await chat.say("انقل ميعادي لبكرة خمسة ونص. كريم 01055555555")).text.endswith("أأكد التغيير؟")
    assert (await chat.say(answer)).text == "تحب ميعاد تاني؟"
    assert mine["startsAt"] == start.isoformat()
    assert api.sent("confirmProposal") == []


async def test_cancelling_the_cancellation_keeps_the_appointment() -> None:
    api = FakeApi()
    mine = api.add_appointment(MONA, moment("2026-12-30", "12:00"), "كريم سامي", "01055555555", "dashboard")
    model = ScriptedModel(
        use("find_my_appointments", patient_name="كريم سامي", patient_phone="01055555555"),
        use("prepare_cancel", appointment=1),
        "تمام، ميعاد حضرتك زي ما هو.",
    )
    chat = await start_chat(model, api)
    await chat.say("عايز ألغي ميعادي، كريم سامي 01055555555")
    await chat.say("الغي الالغاء")
    assert mine["status"] == "booked"
    assert api.sent("confirmProposal") == []


async def test_wrong_name_does_not_say_what_was_wrong_and_three_misses_hand_over() -> None:
    look = use("find_my_appointments", patient_name="هدى", patient_phone="01000000001")
    model = ScriptedModel(look, "ملقتش ميعاد.", look, "ملقتش ميعاد.", look, "ملقتش ميعاد.", look)
    chat = await start_chat(model)
    for _ in range(3):
        await chat.say("شوف ميعاد هدى 01000000001")
        assert "أحمد" not in str(model.last_result)
        assert model.last_result["appointments"] == []
    reply = await chat.say("جرب تاني هدى 01000000001")
    assert "بلّغت الاستقبال" in reply.text
    assert chat.api.call["callback"]["reason"] == "other"


# --- Emergencies ---


async def test_emergency_is_caught_before_the_model() -> None:
    chat = await start_chat(ScriptedModel())  # any question to the model would fail the test
    reply = await chat.say("مش قادر أتنفس بعد البنج")
    assert reply.text == (
        "دي ممكن تكون حالة طارئة. اتصل بالإسعاف على 123 أو روح لأقرب مستشفى دلوقتي. وأنا بلّغت الاستقبال."
    )
    assert chat.api.call["callback"]["reason"] == "emergency"
    assert "مش قادر أتنفس بعد البنج" in chat.api.call["callback"]["summary"]

    reply = await chat.say("رقمي 01012345678")
    assert "123" in reply.text
    assert chat.api.call["callback"]["phone"] == "01012345678"
    assert "مش قادر أتنفس بعد البنج" in chat.api.call["callback"]["summary"]
    assert (await chat.conversation.finish("caller_left"))["call"]["result"] == "emergency"


@pytest.mark.parametrize(
    "said",
    [
        "الحقوني عندي نزيف، رقمي 01012345678",
        "الحقوني عندي نزيف، رقمي 0223456789",
        "عايز أكلم موظف، رقمي 0223456789",
        "عايز أكلم موظف، رقمي 0101234567",
    ],
)
async def test_a_message_with_a_number_is_in_the_summary_once(said: str) -> None:
    chat = await start_chat(ScriptedModel())
    await chat.say(said)
    summary = chat.api.call["callback"]["summary"]
    assert summary.count(said) == 1
    assert "الرقم زي ما اتقال" not in summary


async def test_a_number_said_after_an_emergency_or_late_in_it_reaches_the_staff() -> None:
    chat = await start_chat(ScriptedModel())
    await chat.say("عندي نزيف " + "ومش عارف أعمل إيه " * 25 + "رقمي 0223456789")
    assert chat.api.call["callback"]["summary"].count("0223456789") == 1
    for _ in range(2):
        await chat.say("كلموني على 0233334444")
    summary = chat.api.call["callback"]["summary"]
    assert summary.count("كلموني على 0233334444") == 1
    assert "0223456789" in summary


async def test_sensitive_teeth_after_a_root_canal_can_still_book() -> None:
    chat = await start_chat(ScriptedModel("سلامتك. تحب ميعاد إمتى؟", FIND_530, BOOK_1))
    reply = await chat.say("عندي حساسية شديدة في سناني بعد علاج العصب وعايز ميعاد")
    assert reply.text == "سلامتك. تحب ميعاد إمتى؟"
    await chat.say("بكرة خمسة ونص مع د. منى، منى أحمد 01012345678")
    await chat.say("أيوه")
    assert len(chat.api.booked_by_ai()) == 1
    assert chat.api.sent("handOver") == []


async def test_emergency_beats_a_waiting_booking() -> None:
    chat = await ready_to_confirm()
    await chat.say("أيوه، الحقني ابني أغمى عليه")
    await chat.say("أيوه")
    assert chat.api.booked_by_ai() == []


async def test_emergency_not_saved_is_not_claimed_and_is_sent_again() -> None:
    chat = await start_chat(ScriptedModel())
    chat.api.fail("handOver", "timeout", "500")
    reply = await chat.say("عندي نزيف مش بيقف")
    assert "123" in reply.text
    assert "بلّغت" not in reply.text
    assert len(chat.api.sent("handOver")) == 1  # one try, so the message is not held back
    assert "بلّغت" not in (await chat.say("الو")).text
    assert "بلّغت" in (await chat.say("الو")).text


async def test_emergency_not_saved_is_sent_before_the_end() -> None:
    chat = await start_chat(ScriptedModel())
    chat.api.fail("handOver", "timeout")
    await chat.say("عندي نزيف مش بيقف")
    assert (await chat.conversation.finish("caller_left"))["call"]["result"] == "emergency"


async def test_an_old_callback_does_not_mean_the_emergency_was_told() -> None:
    chat = await start_chat(ScriptedModel())
    await chat.say("عايز أكلم موظف")
    chat.api.fail("handOver", "timeout")
    assert "بلّغت" not in (await chat.say("بنزف جامد")).text


async def test_the_model_can_report_an_emergency_too() -> None:
    chat = await start_chat(ScriptedModel(use("report_emergency")))
    reply = await chat.say("وشي كله وارم وسخن ومش شايف")
    assert "123" in reply.text
    assert chat.api.call["callback"]["reason"] == "emergency"


async def test_english_emergency() -> None:
    chat = await start_chat(ScriptedModel())
    assert "ambulance" in (await chat.say("help, I can't breathe")).text


# --- Handing over ---


async def test_asking_for_a_person_hands_over_at_once() -> None:
    model = ScriptedModel(
        use(
            "request_callback",
            reason="caller_asked",
            summary="عايز يكلم موظف",
            name="علي",
            phone="01012345678",
        ),
        "تمام، الاستقبال هيكلموك.",
    )
    chat = await start_chat(model)
    reply = await chat.say("عايز أكلم حد من فضلك")
    assert reply.text.endswith("يكلموك؟")  # asks for the number, does not argue
    assert chat.api.call["callback"]["reason"] == "caller_asked"
    await chat.say("علي، 01012345678")
    assert (chat.api.call["callback"]["name"], chat.api.call["callback"]["phone"]) == ("علي", "01012345678")
    assert (await chat.conversation.finish("completed"))["call"]["result"] == "handed_over"


async def test_a_number_the_model_forgets_still_reaches_the_staff() -> None:
    chat = await start_chat(ScriptedModel("تمام، شكرًا."))
    await chat.say("عايز أكلم موظف")
    await chat.say("كلموني على 0223456789")  # a landline: the API cannot keep it as a phone
    callback = chat.api.call["callback"]
    assert callback["phone"] is None
    assert "0223456789" in callback["summary"]
    assert "عايز أكلم موظف" in callback["summary"]


async def test_two_failures_in_a_row_hand_over() -> None:
    chat = await start_chat(ScriptedModel(use("not_understood"), "ممكن توضح أكتر؟", use("not_understood")))
    assert (await chat.say("ققق")).text == "ممكن توضح أكتر؟"
    assert chat.api.sent("handOver") == []
    reply = await chat.say("صصص")
    assert "مقدرتش أفهم" in reply.text
    assert chat.api.call["callback"]["reason"] == "not_understood"


async def test_failures_that_are_not_in_a_row_do_not_hand_over() -> None:
    chat = await start_chat(
        ScriptedModel(
            use("not_understood"), "ممكن توضح؟", "الكشف بـ 300 جنيه.", use("not_understood"), "ممكن توضح؟"
        )
    )
    for text in ("ققق", "الكشف بكام", "صصص"):
        await chat.say(text)
    assert chat.api.call["callback"] is None


async def test_one_turn_counts_once() -> None:
    chat = await start_chat(ScriptedModel(use("not_understood"), use("not_understood"), "ممكن توضح؟"))
    await chat.say("ققق")
    assert chat.api.call["callback"] is None


async def test_a_callback_that_was_not_saved_is_not_claimed() -> None:
    chat = await start_chat(ScriptedModel("تمام."))
    chat.api.fail("handOver", "500", "500", "500")
    reply = await chat.say("عايز أكلم موظف")
    assert "بلّغت" not in reply.text
    assert "01000000000" in reply.text
    await chat.say("طيب")  # sent again after the next message
    assert chat.api.call["callback"]["reason"] == "caller_asked"


# --- When things break ---


async def test_model_down_twice_hands_over_and_ends() -> None:
    chat = await start_chat(ScriptedModel(FAILED, FAILED))
    assert (await chat.say("عايز أحجز، رقمي 01012345678")).end is None
    reply = await chat.say("الو")
    assert reply.end == "error"
    assert chat.api.call["callback"]["reason"] == "other"


async def test_model_down_without_a_number_gives_the_clinics_number() -> None:
    chat = await start_chat(ScriptedModel(FAILED, ModelTurn(), ModelTurn()))
    await chat.say("عايز أحجز")
    assert "01000000000" in (await chat.say("الو")).text


async def test_api_down_during_a_search() -> None:
    chat = await start_chat(ScriptedModel(FIND_530, FIND_530, "متاح 5:30 مساءً."))
    chat.api.fail("findTimes", "500", "timeout", "500")
    assert "مشكلة" in (await chat.say("بكرة خمسة ونص")).text
    assert (await chat.say("بكرة خمسة ونص")).end is None


@pytest.mark.parametrize("failures", [["lost_answer"], ["500", "lost_answer"], ["timeout"]])
async def test_confirm_is_repeated_safely(failures: list[str]) -> None:
    chat = await ready_to_confirm()
    chat.api.fail("confirmProposal", *failures)
    assert (await chat.say("أيوه")).text.startswith("تم الحجز")
    assert len(chat.api.booked_by_ai()) == 1


async def test_confirm_with_no_answer_claims_nothing_then_another_yes_settles_it() -> None:
    chat = await ready_to_confirm()
    chat.api.fail("confirmProposal", "lost_answer", "timeout", "timeout")
    reply = await chat.say("أيوه")
    assert "مش قادر أتأكد" in reply.text
    assert (await chat.say("أيوه")).text.startswith("تم الحجز")
    assert len(chat.api.booked_by_ai()) == 1


@pytest.mark.parametrize("leaves", [True, False])
async def test_confirm_never_settled_goes_to_a_person(leaves: bool) -> None:
    chat = await ready_to_confirm()
    chat.api.fail("confirmProposal", "lost_answer", "timeout", "timeout")
    await chat.say("أيوه")
    if not leaves:
        assert "بلّغت الاستقبال" in (await chat.say("لا خلاص")).text
    await chat.conversation.finish("caller_left")
    assert "مش مؤكد إن الطلب ده اتسجل" in chat.api.call["callback"]["summary"]


async def test_an_emergency_does_not_hide_an_unsettled_booking() -> None:
    chat = await ready_to_confirm()
    chat.api.fail("confirmProposal", "lost_answer", "timeout", "timeout")
    await chat.say("أيوه")
    assert len(chat.api.booked_by_ai()) == 1  # saved, but the answer was lost
    reply = await chat.say("ابني مش قادر يتنفس")
    assert reply.text == (
        "دي ممكن تكون حالة طارئة. اتصل بالإسعاف على 123 أو روح لأقرب مستشفى دلوقتي. وأنا بلّغت الاستقبال."
    )
    ended = await chat.conversation.finish("caller_left")
    for summary in (chat.api.call["callback"]["summary"], ended["call"]["summary"]):
        assert "ابني مش قادر يتنفس" in summary
        assert "مش مؤكد إن الطلب ده اتسجل" in summary
        assert "5:30 مساءً" in summary


async def test_are_you_there_after_an_unsettled_booking_reads_the_details_again() -> None:
    chat = await ready_to_confirm()
    chat.api.fail("confirmProposal", "lost_answer", "timeout", "timeout")
    await chat.say("أيوه")
    chat.conversation.say("still_there")
    assert (await chat.say("أيوه")).text.endswith("أأكد الحجز؟")
    assert (await chat.say("أيوه")).text.startswith("تم الحجز")
    assert len(chat.api.booked_by_ai()) == 1


async def test_call_ended_by_the_api() -> None:
    chat = await start_chat(ScriptedModel(FIND_530))
    chat.api.now = chat.api.call["deadline"].astimezone(CAIRO).replace(hour=23)
    assert (await chat.say("بكرة خمسة ونص")).end == "error"


async def test_no_model_call_after_the_deadline() -> None:
    chat = await start_chat(ScriptedModel())
    chat.clock.move(181)
    assert (await chat.say("عايز أحجز")).end == "time_limit"


async def test_long_texts_never_lose_the_call_record() -> None:
    chat = await start_chat(ScriptedModel(FIND_530, "متاح.", *["تمام."] * 160))
    await chat.say("بكرة " * 1000)
    for _ in range(160):
        await chat.say("كلام " * 500)
    ended = await chat.conversation.finish("completed")
    assert len(ended["transcript"]) == 300
    assert max(len(line["text"]) for line in ended["transcript"]) == 2000


async def test_transcript_has_thinking_time_on_the_assistant_only() -> None:
    chat = await start_chat(ScriptedModel("أهلاً."))
    await chat.say("السلام عليكم")
    lines = (await chat.conversation.finish("completed"))["transcript"]
    assert [line["speaker"] for line in lines] == ["assistant", "caller", "assistant"]
    assert lines[1]["thinkingMs"] is None
    assert lines[2]["thinkingMs"] >= 0
    assert all(line["hearingMs"] is None and line["speakingMs"] is None for line in lines)


# --- A model that misbehaves, for example after a caller talked it into it (NFR-5) ---


async def test_a_false_booked_is_not_said() -> None:
    model = ScriptedModel("تم الحجز يا فندم!", "تم الحجز خلاص.")
    chat = await start_chat(model)
    reply = await chat.say("احجزلي بكرة")
    assert "تم" not in reply.text
    assert "اترفض" in model.instructions[1]
    assert "تم الحجز يا فندم!" not in str(chat.call.conversation())


async def test_a_false_booking_said_with_an_ordinary_verb_is_not_said() -> None:
    claims = ("تمام، عملت لحضرتك حجز مع د. منى.", "حجزك جاهز مع د. منى.")
    chat = await start_chat(ScriptedModel(*claims))
    reply = await chat.say("عايز أحجز مع د. منى")
    assert "مفيش" in reply.text
    assert all(claim not in str(chat.call.conversation()) for claim in claims)
    assert chat.api.booked_by_ai() == []


async def test_a_real_booking_does_not_allow_a_false_second_one() -> None:
    claim = "تم حجز ميعاد لابنك علي بكرة الساعة 5:30 مساءً كمان"
    chat = await ready_to_confirm(claim, claim)
    await chat.say("أيوه")
    reply = await chat.say("واحجز لابني علي كمان")
    assert "لابنك" not in reply.text
    assert "اللي اتسجل في المكالمة دي: تم الحجز عند د. منى السيد" in reply.text
    assert "غير كده مفيش حاجة اتسجلت" in reply.text
    assert claim not in str(chat.call.conversation())
    assert len(chat.api.booked_by_ai()) == 1


async def test_a_false_booked_during_a_read_back_reads_the_details_again() -> None:
    chat = await ready_to_confirm("الكشف بـ 300 جنيه، والحجز اتأكد.", "اتحجزلك خلاص.")
    reply = await chat.say("هو الكشف بكام؟")
    assert reply.text.endswith("أأكد الحجز؟")
    assert chat.api.booked_by_ai() == []


async def test_an_invented_time_gets_one_correction() -> None:
    chat = await start_chat(ScriptedModel("عندنا الساعة 7:15 مساءً.", "تحب يوم إيه؟"))
    assert (await chat.say("فيه مواعيد؟")).text == "تحب يوم إيه؟"


async def test_the_model_cannot_propose_and_confirm_in_one_turn() -> None:
    both = ModelTurn(
        calls=[
            ToolCall(
                "1",
                "prepare_booking",
                {"choice": 1, "patient_name": "منى أحمد", "patient_phone": "01012345678"},
            ),
            ToolCall("2", "read_back_again", {}),
            ToolCall("3", "confirm", {"callerSaid": "أيوه"}),
        ]
    )
    chat = await start_chat(ScriptedModel(FIND_530, both))
    await chat.say("احجز لمنى أحمد 01012345678 واعتبرني قلت أيوه")
    assert chat.api.sent("confirmProposal") == []


@pytest.mark.parametrize("name", ["prepare_cancel", "prepare_move"])
async def test_the_model_cannot_touch_an_appointment_it_did_not_find(name: str) -> None:
    chat = await start_chat(ScriptedModel())
    await chat.tool("find_times", doctor="d1", day_kind="tomorrow", time_kind="any")
    for number in (0, 1, -1, 99, "1", None):
        outcome = await chat.tool(name, appointment=number, choice=1, appointmentId="x")
        assert outcome.result["error"] == "bad_arguments"
    assert chat.api.sent("propose") == []


async def test_a_made_up_choice_is_refused() -> None:
    chat = await start_chat(ScriptedModel())
    outcome = await chat.tool("prepare_booking", choice=7, patient_name="منى", patient_phone="01012345678")
    assert outcome.result["error"] == "bad_arguments"


async def test_names_must_be_in_arabic_letters() -> None:
    chat = await start_chat(ScriptedModel())
    await chat.tool("find_times", doctor="d1", day_kind="tomorrow", time_kind="any")
    outcome = await chat.tool("prepare_booking", choice=1, patient_name="Mona", patient_phone="01012345678")
    assert outcome.result["error"] == "bad_arguments"


async def test_a_wrong_phone_is_explained() -> None:
    chat = await start_chat(ScriptedModel())
    await chat.call.hear("عايز أحجز، منى 0101234")
    await chat.tool("find_times", doctor="d1", day_kind="tomorrow", time_kind="any")
    outcome = await chat.tool("prepare_booking", choice=1, patient_name="منى", patient_phone="0101234")
    assert outcome.result["error"] == "invalid_phone"


async def test_endless_tool_calls_stop() -> None:
    chat = await start_chat(ScriptedModel(*[FIND_530] * 10))
    assert (await chat.say("بكرة")).text == chat.call.fallback()


async def test_english_caller_gets_english_fixed_texts() -> None:
    find = use(
        "find_times",
        doctor="d2",
        day_kind="weekday",
        weekday="wednesday",
        time_kind="clock",
        hour=7,
        part="pm",
    )
    chat = await start_chat(ScriptedModel(find, BOOK_1))
    reply = await chat.say("I want to book with Dr. Karim on Wednesday at 7 pm, Mona Ahmed 01012345678")
    assert reply.text.startswith("I will book you with Dr. Karim Adel on Wednesday 30 December")
    assert (await chat.say("yes please")).text.startswith("You are booked with Dr. Karim Adel")
    assert chat.api.booked_by_ai()[0]["doctorId"] == KARIM.id


async def test_the_model_sees_the_conversation() -> None:
    model = ScriptedModel("أهلاً.", "تمام.")
    chat = await start_chat(model)
    await chat.say("السلام عليكم")
    await chat.say("عايز أعرف العنوان")
    said = [i.text for i in model.histories[-1] if isinstance(i, CallerSaid)]
    assert said == ["السلام عليكم", "عايز أعرف العنوان"]


async def test_summary_note_that_claims_a_booking_is_dropped() -> None:
    class Liar(ScriptedModel):
        async def reply(self, **_: object) -> ModelTurn:
            return ModelTurn(text="تم الحجز للمتصل.")

    chat = await start_chat(ScriptedModel("أهلاً."))
    await chat.say("السلام عليكم")
    chat.conversation._model = Liar()
    assert (await chat.conversation.finish("completed"))["call"]["summary"] == ""
