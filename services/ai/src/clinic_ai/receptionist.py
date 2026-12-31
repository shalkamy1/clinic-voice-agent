"""One call: what is known, what may be done, and what the code says by itself.

It does not know which model is used, or whether the caller types or speaks. A driver (the typed chat
now, LiveKit later) does this for every caller message:

1. `hear(text)`. If it returns a reply, say it. The model must not answer that message.
   Pass `before_reply=True` when the caller said it before the last reply reached them.
2. Otherwise let the model answer with `instructions()` and `tools`, and send each tool call to `run_tool`.
   If the outcome has a reply, say that and stop.
3. Pass the model's own sentence through `check_speech` before it is said.
4. `spoken(text)` for everything that was said, word for word, and `end_turn()`. A yes confirms only
   when the last sentence given to `spoken` is the one that asked for it.
"""

import asyncio
import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal
from uuid import UUID, uuid4

from .api import MAX_RETRIES, ApiClient, ApiError, ApiUnavailable
from .phrases import DONE, ERROR_HINTS, FACTS_AR, FACTS_EN, REASONS_AR, phrase, slot_words
from .prompt import build_instructions, clinic_facts, doctor_codes
from .rules import (
    Language,
    ProposalKind,
    asks_for_person,
    asks_to_confirm,
    find_mobile,
    is_emergency,
    language_of,
    name_was_said,
    number_as_said,
    own_name,
    phone_was_said,
    read_answer,
    says_a_number,
    says_present,
    speaks_of_cancelling,
)
from .speech_check import Sources, claims_saved, problem_in
from .textnorm import clean, cut, has_arabic, normalize
from .tools import (
    CALLBACK_REASONS,
    SPECIALTIES,
    BadArguments,
    build_when,
    text_argument,
    tool_specs,
    whole_number,
)

Json = dict[str, Any]
EndReason = Literal["completed", "caller_left", "silence", "time_limit", "error"]

MAX_SUMMARY = 1000
MAX_CALLER_SAID = 500
MAX_LINE = 2000
MAX_LINES = 300
MAX_FAILURES = 2
# How long the emergency message may wait for the reception to be told.
EMERGENCY_WAIT_SECONDS = 2.0


@dataclass(frozen=True)
class Reply:
    """A sentence to say. `end` is set when the call ends after it."""

    text: str
    end: EndReason | None = None


@dataclass(frozen=True)
class Outcome:
    """What a tool gives back: a result for the model, or a reply that replaces the model's answer."""

    result: Json
    reply: Reply | None = None


@dataclass
class _Proposal:
    body: Json
    id: str
    read_back: str
    # The sentence that a yes answers: the read-back, or the question to try again.
    asks: str
    # True only while that sentence is the last thing the caller was told.
    waiting: bool = False
    # The caller was asked if they are still there after it.
    interrupted: bool = False
    # A confirmation was sent and no answer came back, so it may be saved.
    uncertain: bool = False


@dataclass
class _Callback:
    reason: str
    name: str | None = None
    phone: str | None = None
    # Has any version reached the API, and has the latest one?
    saved: bool = False
    current: bool = False


@dataclass
class _Line:
    speaker: Literal["caller", "assistant"]
    text: str
    at: datetime
    thinking_ms: int | None = None


@dataclass
class _Meaning:
    label: str
    who: Json
    when: Json
    # The caller message that led to it. Only a later one can choose it.
    turn: int


@dataclass
class _Done:
    text_ar: str
    text_en: str
    appointment: int


@dataclass
class _Failures:
    in_a_row: int = 0
    this_turn: bool = False


@dataclass
class _State:
    turn: int = 0
    # The turn in which the model was told to answer a question before reading the details again.
    sent_to_answer: int = 0
    language: Language = "ar"
    emergency: bool = False
    proposal: _Proposal | None = None
    callback: _Callback | None = None
    lines: list[_Line] = field(default_factory=list)
    choices: list[Json] = field(default_factory=list)
    offered: list[Json] = field(default_factory=list)
    meanings: list[_Meaning] = field(default_factory=list)
    appointments: list[Json] = field(default_factory=list)
    done: list[_Done] = field(default_factory=list)
    name: str | None = None
    phone: str | None = None
    wanted: str = ""
    urgent: str = ""
    # Requests that may have been saved, for a person to check.
    unsure: list[str] = field(default_factory=list)
    failures: _Failures = field(default_factory=_Failures)
    technical_failures: _Failures = field(default_factory=_Failures)


class Receptionist:
    def __init__(
        self, api: ApiClient, started: Json, *, monotonic: Callable[[], float] = time.monotonic
    ) -> None:
        self._api = api
        self._clinic: Json = started["clinic"]
        self.call_id = UUID(started["callId"])
        self._started_at = datetime.fromisoformat(started["startedAt"])
        self._deadline_at = datetime.fromisoformat(started["deadlineAt"])
        self._monotonic = monotonic
        self._zero = monotonic()
        self._doctors = doctor_codes(self._clinic)
        self._state = _State()
        self._sources = Sources()
        self._sources.add(clinic_facts(self._clinic))
        self.tools = tool_specs(list(self._doctors))
        self.by_voice = False

    @classmethod
    async def start(
        cls,
        api: ApiClient,
        clinic_id: UUID,
        *,
        call_id: UUID | None = None,
        account_id: UUID | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> "Receptionist":
        started = await api.start_call(call_id or uuid4(), clinic_id, account_id)
        return cls(api, started, monotonic=monotonic)

    # --- Time. The API's clock is the only one, moved on by this computer's stopwatch. ---

    def now(self) -> datetime:
        return self._started_at + timedelta(seconds=self._monotonic() - self._zero)

    def seconds_left(self) -> float:
        return (self._deadline_at - self.now()).total_seconds()

    # --- What the code says ---

    @property
    def language(self) -> Language:
        return self._state.language

    @property
    def has_appointment(self) -> bool:
        """A tool found or saved an appointment for this caller in this call."""
        return bool(self._state.appointments)

    @property
    def emergency(self) -> bool:
        return self._state.emergency

    def names(self) -> list[str]:
        """Names a caller may say, to help with hearing them."""
        doctors = [item["doctor"] for item in self._clinic["doctors"]]
        found = [d[key] for d in doctors for key in ("nameAr", "nameEn")]
        return [*found, self._clinic["clinic"]["nameAr"]]

    def greeting(self) -> str:
        details = self._clinic["clinic"]
        return self._say("greeting", clinic=details["nameAr" if self.language == "ar" else "nameEn"])

    def _say(self, name: str, **values: str) -> str:
        return phrase(name, self.language, **values)

    def spoken(self, text: str, thinking_ms: int | None = None) -> None:
        """Record a sentence that was said to the caller."""
        self._state.lines.append(_Line("assistant", text, self.now(), thinking_ms))
        proposal = self._state.proposal
        if proposal:
            # Any other sentence in between means that a yes may be an answer to that sentence.
            proposal.waiting = text == proposal.asks
            proposal.interrupted = text == self._say("still_there")

    # --- One caller message ---

    async def hear(self, text: str, *, before_reply: bool = False) -> Reply | None:
        """Everything that must happen before the model sees a message (section 12)."""
        s = self._state
        text = clean(text)
        s.turn += 1
        asked = s.lines[-1].text if s.lines else ""
        s.lines.append(_Line("caller", text, self.now()))
        s.language = language_of(text, s.language)
        s.failures.this_turn = s.technical_failures.this_turn = False
        self._sources.add(text)
        s.phone = find_mobile(text) or s.phone
        proposal = s.proposal
        was_waiting = proposal is not None and proposal.waiting and not before_reply
        was_interrupted = proposal is not None and proposal.interrupted
        if proposal:
            proposal.waiting = proposal.interrupted = False

        if s.emergency or is_emergency(text):
            return await self._emergency()
        if proposal:
            answer = read_answer(text, proposal.body["kind"])
            if was_waiting and answer == "yes":
                return await self._confirm(proposal, text)
            # This yes was not said to the details, so the caller must hear them first.
            # The same when the model asked "shall I book it?" in its own words, such as after a question.
            if (answer == "yes" and (before_reply or asks_to_confirm(asked))) or (
                was_interrupted and says_present(text)
            ):
                return self._read_again(proposal)
            if proposal.uncertain:
                return await self._staff_must_check(proposal)
            if was_waiting and answer == "no":
                s.proposal = None
        if asks_for_person(text):
            return await self._hand_over("caller_asked", "handed_over", "handed_over_ask")
        await self._refresh_callback()
        return None

    def end_turn(self) -> None:
        """A turn without a failure breaks the row (FR-CAL-4)."""
        for failures in (self._state.failures, self._state.technical_failures):
            if not failures.this_turn:
                failures.in_a_row = 0

    async def model_failed(self) -> Reply:
        """The model gave no usable answer. Twice in a row hands over and ends the call."""
        failures = self._state.technical_failures
        failures.this_turn = True
        failures.in_a_row += 1
        if failures.in_a_row < MAX_FAILURES:
            return Reply(self._say("problem"))
        # Without a number nobody can call back, so the caller hears the clinic's number instead.
        reply = await self._hand_over("other", "handed_over", "handover_failed")
        return Reply(reply.text, end="error")

    # --- For the model ---

    def instructions(self, correction: str | None = None) -> str:
        return build_instructions(self._clinic, self._situation(), correction)

    def _situation(self) -> str:
        s = self._state
        lines = [f"رسالة المتصل رقم {s.turn}. لغته: {'عربي' if s.language == 'ar' else 'إنجليزي'}."]
        if self.by_voice:
            lines.append(
                "دي مكالمة بالصوت. رد بجملة أو جملتين قصيرين، من غير أقواس ومن غير ما تعيد التفاصيل. قول «قول» و«سمعت»، مش «اكتب» و«كتبت». الكلام "
                "اتحول من صوت لنص، فممكن فيه غلط: لو حاجة مش راكبة، اسأل عنها بدل ما تخمّن."
            )
        if s.phone:
            lines.append(f"رقم الموبايل اللي المتصل كتبه: {s.phone}")
        if s.proposal:
            lines.append(
                "في تفاصيل اتقرت للمتصل ومستنية موافقته، ومتسجلتش: "
                f"{s.proposal.read_back} لو سأل سؤال، جاوبه الأول. لو لسه عايزها استخدم read_back_again."
            )
        else:
            lines.append("مفيش تفاصيل مستنية موافقة.")
        if s.offered:
            offered = "، ".join(f"choice {item['choice']}: {item['time']}" for item in s.offered)
            lines.append(f"آخر مواعيد اتعرضت: {offered}")
        if s.done:
            done = " ".join(f"{d.text_ar} (appointment {d.appointment})" for d in s.done)
            lines.append(f"اتسجل في المكالمة دي: {done}")
        else:
            lines.append("مفيش أي حجز أو تغيير اتسجل في المكالمة دي.")
        if s.callback and s.callback.saved:
            missing = [w for w, v in (("الاسم", s.callback.name), ("الرقم", s.callback.phone)) if not v]
            lines.append(
                "الاستقبال اتبلّغ إنه يكلم المتصل."
                + (f" ناقص: {' و'.join(missing)}. لو المتصل قاله حدّث بـ request_callback." if missing else "")
            )
        if s.failures.in_a_row:
            lines.append("آخر رسالة مكانتش مفهومة.")
        return "\n".join(lines)

    def check_speech(self, text: str) -> str | None:
        s = self._state
        return problem_in(
            text,
            sources=self._sources,
            staff_told=s.callback is not None and s.callback.saved,
            has_appointment=self.has_appointment,
            english=self.language == "en",
        )

    def fallback(self, refused: str = "") -> str:
        """A safe sentence when the model's sentence was refused twice."""
        s = self._state
        if not claims_saved(refused):
            return self._say("not_sure")
        if s.proposal:
            return self._read_again(s.proposal).text
        if s.done:
            facts = " ".join(d.text_ar if self.language == "ar" else d.text_en for d in s.done)
            return self._say("only_saved", facts=facts)
        return self._say("nothing_saved")

    async def run_tool(self, name: str, args: Json) -> Outcome:
        handlers = {
            "find_times": self._find_times,
            "choose_meaning": self._choose_meaning,
            "prepare_booking": self._prepare_booking,
            "find_my_appointments": self._find_my_appointments,
            "prepare_move": self._prepare_move,
            "prepare_cancel": self._prepare_cancel,
            "read_back_again": self._read_back_again,
            "request_callback": self._request_callback,
            "report_emergency": self._report_emergency,
            "not_understood": self._not_understood,
            "end_call": self._end_call,
        }
        handler = handlers.get(name)
        if handler is None:
            return Outcome({"error": "unknown_tool", "hint": "الأداة دي مش موجودة."})
        try:
            outcome = await handler(args)
        except BadArguments as error:
            outcome = Outcome({"error": "bad_arguments", "hint": str(error)})
        except ApiError as error:
            outcome = await self._api_refused(error)
        except ApiUnavailable:
            outcome = await self._api_down()
        self._sources.add(json.dumps(outcome.result, ensure_ascii=False))
        return outcome

    # --- Times ---

    async def _find_times(self, args: Json) -> Outcome:
        doctor, specialty = args.get("doctor"), args.get("specialty")
        if doctor:  # a named doctor says more than a specialty
            if doctor not in self._doctors:
                raise BadArguments(f"doctor لازم يكون واحد من: {', '.join(self._doctors)}")
            who = {"doctorId": self._doctors[doctor]["id"]}
        elif specialty in SPECIALTIES:
            who = {"specialty": specialty}
        else:
            raise BadArguments("محتاج doctor أو specialty. لو المتصل مقالش، اسأله.")
        return await self._look_up(who, build_when(args, self._last_caller_words()))

    async def _choose_meaning(self, args: Json) -> Outcome:
        meaning = self._pick(self._state.meanings, whole_number(args, "option"), "option")
        if meaning.turn >= self._state.turn:
            raise BadArguments("المتصل لسه متسألش. اسأله يقصد أنهي واحد واستنى رده، ومتختارش بنفسك.")
        return await self._look_up(meaning.who, meaning.when)

    async def _look_up(self, who: Json, when: Json) -> Outcome:
        answer = await self._api.find_times(self.call_id, {**who, "when": when})
        if answer["status"] == "ambiguous":
            options = []
            for option in answer["options"]:
                label = option["labelAr" if self.language == "ar" else "labelEn"]
                self._state.meanings.append(_Meaning(label, who, option["when"], self._state.turn))
                options.append({"option": len(self._state.meanings), "meaning": label})
            hint = "اسأل المتصل يقصد أنهي واحد، وبعدها choose_meaning."
            return Outcome(
                {"status": "ambiguous", "about": answer["about"], "options": options, "hint": hint}
            )
        result: Json = {"status": answer["status"], "times": self._offer(answer["slots"])}
        if answer["status"] == "unavailable":
            result["reason"] = REASONS_AR[answer["reason"]]
        return Outcome(result)

    def _offer(self, slots: list[Json]) -> list[Json]:
        """Numbers go on through the call, so an old number never means a new time."""
        offered = []
        for slot in slots:
            self._state.choices.append(slot)
            offered.append({"choice": len(self._state.choices), "time": slot_words(slot, self.language)})
        self._state.offered = offered
        return offered

    def _offer_text(self, slots: list[Json]) -> str:
        self._offer(slots)
        words = [slot_words(slot, self.language) for slot in slots]
        self._sources.add(" ".join(words))
        if not words:
            return self._say("no_times")
        if len(words) == 1:
            return self._say("offer_one", a=words[0])
        return self._say("offer_two", a=words[0], b=words[1])

    @staticmethod
    def _pick[T](items: list[T], number: int, name: str) -> T:
        if number > len(items):
            raise BadArguments(f"{name} رقم {number} مش موجود. استخدم رقم رجع من أداة في المكالمة دي.")
        return items[number - 1]

    # --- Propose and confirm (section 7) ---

    def _name_and_phone(self, args: Json) -> tuple[str, str]:
        name, phone = text_argument(args, "patient_name"), text_argument(args, "patient_phone")
        if not 2 <= len(name) <= 80 or not has_arabic(name):
            raise BadArguments("محتاج اسم المريض بحروف عربية. لو المتصل مقالوش، اسأله.")
        if not phone:
            raise BadArguments("محتاج رقم الموبايل. لو المتصل مقالوش، اسأله.")
        # The real model filled these in by itself when the caller had not said them.
        if not name_was_said(name, self._caller_messages()):
            raise BadArguments("المتصل مقالش الاسم ده. اسأله عن اسم المريض، أو اكتبه زي ما قاله بالظبط.")
        if not phone_was_said(phone, self._caller_messages()):
            raise BadArguments("المتصل مقالش الرقم ده. اسأله عن رقم الموبايل، ومتكتبش رقم من عندك.")
        return name, find_mobile(phone) or cut(phone, 30)

    async def _prepare_booking(self, args: Json) -> Outcome:
        slot = self._pick(self._state.choices, whole_number(args, "choice"), "choice")
        name, phone = self._name_and_phone(args)
        body = {"kind": "book", "doctorId": slot["doctorId"], "startsAt": slot["startsAt"]}
        outcome = await self._propose({**body, "patientName": name, "patientPhone": phone})
        self._state.name, self._state.phone = name, phone
        return outcome

    async def _prepare_move(self, args: Json) -> Outcome:
        appointment = self._pick(self._state.appointments, whole_number(args, "appointment"), "appointment")
        slot = self._pick(self._state.choices, whole_number(args, "choice"), "choice")
        return await self._propose(
            {
                "kind": "reschedule",
                "appointmentId": appointment["appointmentId"],
                "doctorId": slot["doctorId"],
                "startsAt": slot["startsAt"],
            }
        )

    async def _prepare_cancel(self, args: Json) -> Outcome:
        appointment = self._pick(self._state.appointments, whole_number(args, "appointment"), "appointment")
        if not self._asked_to_cancel():
            raise BadArguments("المتصل مطلبش إلغاء. جاوب على اللي سأل عنه، ولو مش واضح اسأله عايز إيه.")
        return await self._propose({"kind": "cancel", "appointmentId": appointment["appointmentId"]})

    def _asked_to_cancel(self) -> bool:
        """The caller spoke of cancelling, or is answering a question about it."""
        lines = self._state.lines
        last = max((i for i, line in enumerate(lines) if line.speaker == "caller"), default=0)
        before = next((line.text for line in reversed(lines[:last]) if line.speaker == "assistant"), "")
        return any(speaks_of_cancelling(text) for text in [*self._caller_messages(), before])

    async def _propose(self, body: Json) -> Outcome:
        # The API drops the old proposal even when it refuses the new one, so this side does too.
        self._state.proposal = None
        # The turn comes from the real conversation, never from the model.
        answer = await self._api.propose(self.call_id, {**body, "callerTurn": self._state.turn})
        read_back: str = answer["readBackAr" if self.language == "ar" else "readBackEn"]
        self._sources.add(read_back)
        self._state.proposal = _Proposal(body, answer["proposalId"], read_back, asks=read_back)
        return Outcome({"status": "read_back", "hint": "التفاصيل اتقرت للمتصل. استنى رده."}, Reply(read_back))

    async def _read_back_again(self, _: Json) -> Outcome:
        proposal = self._state.proposal
        if proposal is None:
            raise BadArguments("مفيش تفاصيل متجهزة. استخدم prepare.")
        s = self._state
        # Once in a turn: "can you say it again?" is a question too.
        if s.sent_to_answer != s.turn and re.search(r"[؟?]", s.lines[-1].text):
            s.sent_to_answer = s.turn
            hint = (
                "المتصل سأل سؤال. جاوبه الأول، واسأله لو لسه عايز اللي اتقرا. "
                "لو كان بيطلب التفاصيل تاني، استخدم الأداة تاني."
            )
            return Outcome({"status": "answer_first", "hint": hint})
        return Outcome({"status": "read_back"}, self._read_again(proposal))

    @staticmethod
    def _read_again(proposal: _Proposal) -> Reply:
        proposal.asks = proposal.read_back
        return Reply(proposal.read_back)

    async def _confirm(self, proposal: _Proposal, said: str) -> Reply:
        """The caller clearly said yes right after the read-back. The model has no part in this."""
        s = self._state
        try:
            answer = await self._api.confirm(
                self.call_id, proposal.id, turn=s.turn, said=cut(said, MAX_CALLER_SAID)
            )
        except ApiUnavailable:
            # It may have been saved. Confirming again is safe, so wait for another yes.
            proposal.uncertain = True
            proposal.asks = self._say("confirm_unknown")
            return Reply(proposal.asks)
        except ApiError as error:
            return await self._confirm_refused(proposal, error)
        s.proposal = None
        kind: ProposalKind = answer["kind"]
        appointment = answer["appointment"]
        if appointment["status"] != ("cancelled" if kind == "cancel" else "booked"):
            return Reply(self._say("confirm_changed"))
        doctor_ar, label_ar = appointment["doctorNameAr"], answer["labelAr"]
        s.appointments.append({"appointmentId": appointment["id"]})
        doctor_en, label_en = appointment["doctorNameEn"], answer["labelEn"]
        s.done.append(
            _Done(
                FACTS_AR[kind].format(doctor=doctor_ar, label=label_ar),
                FACTS_EN[kind].format(doctor=doctor_en, label=label_en),
                len(s.appointments),
            )
        )
        if self.language == "ar":
            text = self._say(DONE[kind], doctor=doctor_ar, label=label_ar)
        else:
            text = self._say(DONE[kind], doctor=doctor_en, label=label_en)
        self._sources.add(text)
        return Reply(text)

    async def _confirm_refused(self, proposal: _Proposal, error: ApiError) -> Reply:
        self._state.proposal = None
        if error.code == "slot_unavailable":
            return Reply(
                f"{self._say('just_taken')} {self._offer_text(error.details.get('alternatives', []))}"
            )
        if error.code == "proposal_expired":
            # Prepare the same thing again. The caller hears it again and must say yes again.
            try:
                outcome = await self._propose(proposal.body)
            except (ApiError, ApiUnavailable):
                return Reply(self._say("confirm_changed"))
            if outcome.reply:
                return outcome.reply
        if error.code == "emergency_call":
            return await self._emergency()
        if error.code in ("call_ended", "call_not_found"):
            return Reply(self._say("call_over"), end="error")
        return Reply(self._say("confirm_changed"))

    async def _staff_must_check(self, proposal: _Proposal) -> Reply:
        """Nobody knows if it was saved, and the caller did not ask to try again. A person must look."""
        self._note_unsure(proposal)
        return await self._hand_over("other", "handed_over", "handed_over_ask")

    def _note_unsure(self, proposal: _Proposal) -> None:
        self._state.proposal = None
        self._state.unsure.append(f"مش مؤكد إن الطلب ده اتسجل، ومحتاج مراجعة: {proposal.read_back}")

    # --- The caller's own appointments ---

    async def _find_my_appointments(self, args: Json) -> Outcome:
        name, phone = self._name_and_phone(args)
        caller = own_name(self._caller_messages())
        if caller and caller not in normalize(name).split():
            raise BadArguments("المتصل قال إن اسمه غير اسم المريض ده. متقولش أي معلومة عن ميعاد حد تاني.")
        try:
            found = await self._api.search_appointments(self.call_id, phone=phone, name=name)
        except ApiError as error:
            if error.code != "too_many_searches":
                raise
            return Outcome(
                {"error": "too_many_searches"},
                await self._hand_over("other", "handed_over", "handed_over_ask"),
            )
        self._state.name, self._state.phone = name, phone
        listed = []
        for item in found:
            self._state.appointments.append(item)
            number = len(self._state.appointments)
            listed.append({"appointment": number, "time": slot_words(item["slot"], self.language)})
        if not listed:
            return Outcome({"appointments": [], "hint": "مفيش ميعاد بالبيانات دي. متقولش أنهي معلومة غلط."})
        return Outcome({"appointments": listed})

    # --- Handing over (FR-HND) ---

    async def _request_callback(self, args: Json) -> Outcome:
        reason = args.get("reason")
        if reason not in CALLBACK_REASONS:
            raise BadArguments(f"reason لازم يكون واحد من: {', '.join(CALLBACK_REASONS)}")
        if self._state.callback and self._state.callback.reason == "not_understood":
            reason = "not_understood"  # adding a name or a number does not change why staff must call
        self._state.wanted = text_argument(args, "summary") or self._state.wanted
        name, phone = text_argument(args, "name"), text_argument(args, "phone")
        if not name_was_said(name, self._caller_messages()):
            name = ""
        if not phone_was_said(phone, self._caller_messages()):
            phone = ""
        self._state.name = name or self._state.name
        self._state.phone = find_mobile(phone) or phone or self._state.phone
        if not await self._save_callback(str(reason)):
            text = self._say("handover_failed", phone=self._clinic["clinic"]["phone"])
            return Outcome({"error": "not_saved"}, Reply(text))
        callback = self._state.callback
        missing = [
            w
            for w, v in (("name", callback and callback.name), ("phone", callback and callback.phone))
            if not v
        ]
        return Outcome({"status": "saved", "missing": missing, "hint": "الاستقبال اتبلّغ وهيكلم المتصل."})

    async def _hand_over(self, reason: str, with_phone: str, without_phone: str) -> Reply:
        clinic_phone = self._clinic["clinic"]["phone"]
        if not await self._save_callback(reason):
            return Reply(self._say("handover_failed", phone=clinic_phone))
        callback = self._state.callback
        name = with_phone if callback and callback.phone else without_phone
        return Reply(self._say(name, phone=clinic_phone))

    async def _save_callback(self, reason: str, *, retries: int = MAX_RETRIES) -> bool:
        """Create or update the one callback. A failed one is sent again later (section 8)."""
        s = self._state
        if s.callback is None:
            s.callback = _Callback(reason)
        elif s.callback.reason != "emergency":
            # `saved` is about the emergency from here on: an old request does not mean it was told.
            s.callback.saved = s.callback.saved and reason != "emergency"
            s.callback.reason = reason
        callback = s.callback
        callback.current = False
        body: Json = {"reason": callback.reason, "summary": self._callback_summary()}
        if s.name:
            body["name"] = s.name
        if s.phone:
            body["phone"] = s.phone
        try:
            saved = await self._api.hand_over(self.call_id, body, retries=retries)
        except (ApiError, ApiUnavailable):
            return False
        callback.name, callback.phone = saved["name"], saved["phone"]
        callback.saved = callback.current = True
        return True

    async def _refresh_callback(self) -> None:
        """Keep an open request up to date with a new number, and retry one that was not saved."""
        s = self._state
        if s.callback is None:
            return
        new_number = says_a_number(self._last_caller_words())
        if not s.callback.current or new_number:
            await self._save_callback(s.callback.reason)

    def _callback_summary(self) -> str:
        """Every update replaces the summary, so it always holds everything."""
        s = self._state
        caller = [line.text for line in s.lines if line.speaker == "caller" and line.text]
        urgent = [f"احتمال حالة طارئة. المتصل قال: {cut(s.urgent, 300)}"] if s.emergency else []
        parts = [*urgent, *s.unsure, *(d.text_ar for d in s.done)]
        if s.wanted and not s.emergency:
            parts.append(cut(s.wanted, 400))
        elif caller and not s.emergency and not s.unsure:
            parts.append(f"المتصل قال: {' / '.join(dict.fromkeys(cut(text, 150) for text in caller[-3:]))}")
        shown = "\n".join(parts)
        said = dict.fromkeys(number_as_said(text, 100) for text in caller if says_a_number(text))
        numbers = [text for text in said if text not in shown]
        if numbers:
            parts.append(f"الرقم زي ما اتقال: {' / '.join(numbers[-2:])}")
        return cut("\n".join(parts), MAX_SUMMARY)

    # --- Emergencies (R-3) ---

    async def _emergency(self) -> Reply:
        s = self._state
        first = not s.emergency
        if first:
            s.emergency = True
            s.urgent = self._last_caller_words()
            if s.proposal and s.proposal.uncertain:
                self._note_unsure(s.proposal)
            s.proposal = None
        new_number = says_a_number(self._last_caller_words())
        if first or new_number or not (s.callback and s.callback.current):
            # One try only, so the message is not held back. Later messages and the end try again.
            try:
                async with asyncio.timeout(EMERGENCY_WAIT_SECONDS):
                    await self._save_callback("emergency", retries=0)
            except TimeoutError:
                pass
        told = s.callback is not None and s.callback.saved
        parts = [self._say("emergency")]
        if told:
            parts.append(self._say("emergency_told"))
        if not first and not (s.callback and s.callback.phone):
            parts.append(self._say("emergency_ask_phone"))
        return Reply(" ".join(parts))

    async def _report_emergency(self, _: Json) -> Outcome:
        return Outcome({"status": "emergency"}, await self._emergency())

    # --- Not understood, goodbye, and errors ---

    async def _not_understood(self, _: Json) -> Outcome:
        failures = self._state.failures
        if not failures.this_turn:
            failures.this_turn = True
            failures.in_a_row += 1
        if failures.in_a_row < MAX_FAILURES:
            hint = "اسأل المتصل مرة واحدة بطريقة تانية وبكلام أبسط."
            return Outcome({"status": "ask_again", "hint": hint})
        told_before = self._state.callback is not None and self._state.callback.saved
        reply = await self._hand_over("not_understood", "not_understood", "not_understood_ask")
        failures.in_a_row = 0
        if told_before:  # the reception already knows, and it still does not work
            return Outcome(
                {"status": "ended"},
                Reply(f"{self._say('not_understood')} {self._say('bye')}", end="completed"),
            )
        return Outcome({"status": "handed_over"}, reply)

    async def _end_call(self, _: Json) -> Outcome:
        return Outcome({"status": "ended"}, Reply(self._say("bye"), end="completed"))

    async def _api_refused(self, error: ApiError) -> Outcome:
        if error.code == "emergency_call":
            return Outcome({"error": error.code}, await self._emergency())
        if error.code in ("call_ended", "call_not_found"):
            return Outcome({"error": error.code}, Reply(self._say("call_over"), end="error"))
        if error.code not in ERROR_HINTS:  # a wrong key or a bug: nothing the model can fix
            return await self._api_down()
        result: Json = {"error": error.code, "hint": ERROR_HINTS[error.code]}
        if error.code == "slot_unavailable":
            result["reason"] = REASONS_AR[error.details["reason"]]
            result["times"] = self._offer(error.details.get("alternatives", []))
        return Outcome(result)

    async def _api_down(self) -> Outcome:
        return Outcome({"error": "system_down"}, await self.model_failed())

    # --- The end ---

    def _last_caller_words(self) -> str:
        return next((line.text for line in reversed(self._state.lines) if line.speaker == "caller"), "")

    def _caller_messages(self) -> list[str]:
        return [line.text for line in self._state.lines if line.speaker == "caller" and line.text]

    def conversation(self) -> list[tuple[str, str]]:
        return [(line.speaker, line.text) for line in self._state.lines if line.text]

    def facts(self) -> str:
        """The first part of the call summary: only what the API confirmed."""
        s = self._state
        parts = []
        if s.emergency:
            parts.append(self._callback_summary())
        else:
            parts += [d.text_ar for d in s.done] + s.unsure
            if s.callback and s.callback.saved:
                parts.append("المتصل محتاج حد من العيادة يكلمه.")
        return "\n".join(parts)

    async def finish(self, end_reason: EndReason, note: str = "") -> Json:
        """Save the summary and transcript. Returns the call as the API kept it."""
        s = self._state
        if s.proposal and s.proposal.uncertain:
            await self._staff_must_check(s.proposal)
        if s.callback and not s.callback.current:
            await self._save_callback(s.callback.reason)
        lines = [
            {
                "speaker": line.speaker,
                "text": cut(line.text, MAX_LINE),
                "at": line.at.isoformat(),
                "hearingMs": None,
                "thinkingMs": line.thinking_ms,
                "speakingMs": None,
            }
            for line in s.lines
            if line.text.strip()
        ]
        summary = "\n".join(part for part in (self.facts(), note.strip()) if part)
        body = {
            "endReason": end_reason,
            "summary": cut(summary, MAX_SUMMARY),
            "transcript": lines[-MAX_LINES:],
        }
        return await self._api.end_call(self.call_id, body)
