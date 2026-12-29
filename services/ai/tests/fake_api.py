"""An API in memory for the tests. Every request and answer is checked against docs/openapi.yaml."""

import json
import re
from collections import defaultdict
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
from contract import check_answer, find_operation, request_problems
from fake_times import CAIRO, Doctor, Json, Times, at, label, weekday_of

SERVICE_KEY = "test-key-that-is-long-enough-0123456789"
NOW = datetime(2026, 12, 28, 12, 0, tzinfo=CAIRO)
MONA = Doctor(
    "11111111-1111-4111-8111-111111111111", "د. منى السيد", "Dr. Mona El-Sayed", "general", 30,
    [(d, s, e) for d in (6, 0, 1, 2, 3, 4) for s, e in ((540, 840), (1020, 1320))],
)  # fmt: skip
KARIM = Doctor(
    "22222222-2222-4222-8222-222222222222", "د. كريم عادل", "Dr. Karim Adel", "orthodontics", 30,
    [(d, 960, 1260) for d in (6, 1, 3)],
)  # fmt: skip
SARA = Doctor(
    "33333333-3333-4333-8333-333333333333", "د. سارة نبيل", "Dr. Sara Nabil", "pediatric", 20,
    [(d, 720, 1080) for d in (0, 2, 4)],
)  # fmt: skip
NEW = Doctor("44444444-4444-4444-8444-444444444444", "د. جديد", "Dr. New", "surgery", 30, [])
PATIENTS = [
    "أحمد سمير", "فاطمة حسن", "محمود علي", "نورا إبراهيم", "يوسف خالد", "هدى مصطفى",
    "عمر فاروق", "سلمى طارق", "حسن عبد الله", "ليلى أشرف", "مروان سعيد", "دينا وائل",
]  # fmt: skip
SPECIALTIES = {
    "general": ("أسنان عام", "General dentistry"),
    "orthodontics": ("تقويم الأسنان", "Orthodontics"),
    "pediatric": ("أسنان الأطفال", "Children's dentistry"),
    "endodontics": ("علاج الجذور", "Root canal treatment"),
    "surgery": ("جراحة الفم", "Oral surgery"),
}
PRICES = [
    ("كشف", "Check-up", 300), ("تنظيف وتلميع", "Cleaning and polishing", 600), ("حشو عادي", "Filling", 800),
    ("علاج عصب", "Root canal", 2000), ("خلع عادي", "Simple extraction", 500),
    ("استشارة تقويم", "Orthodontic consultation", 400),
]  # fmt: skip


class Refused(Exception):
    def __init__(self, status: int, code: str, **details: Any) -> None:
        super().__init__(code)
        self.status, self.code, self.details = status, code, details


def clean_phone(value: str) -> str:
    digits = re.sub(r"[\s\-()]", "", value.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")))
    digits = re.sub(r"^(?:\+20|0020|20)(?=\d{10}$)", "0", digits)
    if not re.fullmatch(r"01[0125]\d{8}", digits):
        raise Refused(400, "invalid_phone")
    return digits


def _name_words(name: str) -> list[str]:
    name = re.sub(r"[\u064B-\u0652\u0640]", "", name.lower())
    return name.translate(str.maketrans("أإآةى", "اااهي")).split()


def names_match(given: str, saved: str) -> bool:
    given_words, saved_words = _name_words(given), _name_words(saved)
    rest = iter(saved_words)
    return given_words[0] == saved_words[0] and all(word in rest for word in given_words)


class FakeApi:
    """One clinic copy with the seed of section 11. `fail` makes the next calls of one operation go wrong."""

    def __init__(self, now: datetime = NOW, call_seconds: int = 180) -> None:
        self.now = now
        self.clinic_id = uuid4()
        self.doctors = [MONA, KARIM, SARA, NEW]
        self.holiday = now.date() + timedelta(
            days=13 if weekday_of(now.date() + timedelta(days=12)) == 5 else 12
        )
        self.appointments: dict[str, Json] = {}
        self.calls: dict[str, Json] = {}
        self.proposals: dict[str, Json] = {}
        self.requests: list[tuple[str, Any]] = []
        self.start_error: Refused | None = None
        self._call_seconds = call_seconds
        self._failures: defaultdict[str, list[str]] = defaultdict(list)
        self.times = Times(lambda: self.now, {self.holiday}, self._is_taken)
        self._seed()

    def _seed(self) -> None:
        patient = 0
        for offset in range(4):
            day = NOW.date() + timedelta(days=offset)
            for doctor in self.doctors:
                starts = self.times.starts(doctor, day)
                for index in (1, 4, 10):
                    if index < len(starts):
                        number = patient % 12
                        self.add_appointment(
                            doctor, starts[index], PATIENTS[number], f"010000000{number + 1:02d}", "seed"
                        )
                        patient += 1

    # --- For the tests ---

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    def fail(self, operation: str, *how: str) -> None:
        """`timeout` loses the request, `lost_answer` does the work and loses the answer, `500` is an error."""
        self._failures[operation] += how

    def sent(self, operation: str) -> list[Any]:
        return [body for name, body in self.requests if name == operation]

    def booked_by_ai(self) -> list[Json]:
        return [a for a in self.appointments.values() if a["source"] == "ai" and a["status"] == "booked"]

    @property
    def call(self) -> Json:
        return next(iter(self.calls.values()))

    def add_appointment(self, doctor: Doctor, start: datetime, name: str, phone: str, source: str) -> Json:
        appointment = {
            "id": str(uuid4()),
            "doctorId": doctor.id,
            "doctorNameAr": doctor.name_ar,
            "doctorNameEn": doctor.name_en,
            "patientName": name,
            "patientPhone": phone,
            "startsAt": start.isoformat(),
            "endsAt": (start + timedelta(minutes=doctor.minutes)).isoformat(),
            "status": "booked",
            "source": source,
        }
        self.appointments[appointment["id"]] = appointment
        return appointment

    def _is_taken(self, doctor_id: str, start: datetime, end: datetime, ignore: str = "") -> bool:
        return any(
            a["doctorId"] == doctor_id
            and a["status"] == "booked"
            and a["id"] != ignore
            and datetime.fromisoformat(a["startsAt"]) < end
            and start < datetime.fromisoformat(a["endsAt"])
            for a in self.appointments.values()
        )

    # --- HTTP ---

    def _handle(self, request: httpx.Request) -> httpx.Response:
        method, path = request.method, request.url.path
        template, _, operation = find_operation(method, path)
        name: str = operation["operationId"]
        body = json.loads(request.content)
        self.requests.append((name, body))
        failure = self._failures[name].pop(0) if self._failures[name] else ""
        if failure == "timeout":
            raise httpx.ConnectTimeout("no answer", request=request)
        if failure == "500":
            return self._answer(method, path, 500, {"error": {"code": "internal_error", "message": "x"}})
        try:
            if request.headers.get("authorization") != f"Bearer {SERVICE_KEY}":
                raise Refused(401, "bad_service_key")
            found = request_problems(method, path, body)
            if found:
                raise Refused(400, "validation_failed", fields=[{"path": "", "problem": p} for p in found])
            values = path.split("/")[len("/v1/ai/calls".split("/")) :]
            handlers: dict[str, Callable[..., tuple[int, Json]]] = {
                "startCall": self._start,
                "findTimes": self._find_times,
                "searchAppointments": self._search,
                "propose": self._propose,
                "confirmProposal": self._confirm,
                "handOver": self._hand_over,
                "endCall": self._end,
            }
            ids = [v for v, t in zip(values, template.split("/")[4:], strict=True) if t.startswith("{")]
            for value in ids:
                UUID(value)
            status, answer = handlers[name](*ids, body)
        except Refused as refused:
            error: Json = {"code": refused.code, "message": "for developers"}
            if refused.details:
                error["details"] = refused.details
            status, answer = refused.status, {"error": error}
        if failure == "lost_answer":
            raise httpx.ReadTimeout("answer lost", request=request)
        return self._answer(method, path, status, answer)

    @staticmethod
    def _answer(method: str, path: str, status: int, body: Json) -> httpx.Response:
        check_answer(method, path, status, body)
        return httpx.Response(status, json=body)

    # --- Operations ---

    def _live(self, call_id: str) -> Json:
        if call_id not in self.calls:
            raise Refused(404, "call_not_found")
        call = self.calls[call_id]
        if call["ended"] or self.now > call["deadline"] + timedelta(seconds=15):
            raise Refused(409, "call_ended")
        return call

    def _start(self, call_id: str, body: Json) -> tuple[int, Json]:
        if self.start_error:
            raise self.start_error
        if body["clinicId"] != str(self.clinic_id):
            raise Refused(404, "clinic_not_found")
        new = call_id not in self.calls
        if new:
            self.calls[call_id] = {
                "id": call_id, "started": self.now, "deadline": self.now + timedelta(seconds=self._call_seconds),
                "ended": None, "callback": None, "matched": set(), "failed_searches": 0, "confirmed": [],
            }  # fmt: skip
        call = self._live(call_id)
        answer = {
            "callId": call_id,
            "startedAt": call["started"].isoformat(),
            "deadlineAt": call["deadline"].isoformat(),
            "clinic": self.settings(),
        }
        return (201 if new else 200), answer

    def settings(self) -> Json:
        def hours(doctor: Doctor) -> list[Json]:
            return [{"weekday": d, "start": _hhmm(s), "end": _hhmm(e)} for d, s, e in sorted(doctor.hours)]

        return {
            "clinic": {
                "nameAr": "عيادة سنان التجريبية", "nameEn": "Senan Demo Dental Clinic",
                "addressAr": "12 شارع النموذج، القاهرة", "addressEn": "12 Example Street, Cairo",
                "phone": "01000000000",
            },
            "specialties": [{"code": c, "nameAr": a, "nameEn": e} for c, (a, e) in SPECIALTIES.items()],
            "openingHours": self._opening_hours(),
            "doctors": [
                {
                    "doctor": {
                        "id": d.id, "nameAr": d.name_ar, "nameEn": d.name_en, "specialty": d.specialty,
                        "appointmentMinutes": d.minutes, "active": True,
                    },
                    "hours": hours(d),
                }
                for d in self.doctors
            ],
            "holidays": [{"date": self.holiday.isoformat(), "nameAr": "إجازة تجريبية", "nameEn": "Demo holiday"}],
            "prices": [{"nameAr": a, "nameEn": e, "priceEgp": p} for a, e, p in PRICES],
            "insurers": [
                {"nameAr": "تأمين النموذج", "nameEn": "Example Insurance"},
                {"nameAr": "الرعاية التجريبية", "nameEn": "Demo Care"},
            ],
        }  # fmt: skip

    def _opening_hours(self) -> list[Json]:
        joined: list[tuple[int, int, int]] = []
        for weekday, start, end in sorted(h for d in self.doctors for h in d.hours):
            if joined and joined[-1][0] == weekday and start <= joined[-1][2]:
                joined[-1] = (weekday, joined[-1][1], max(end, joined[-1][2]))
            else:
                joined.append((weekday, start, end))
        return [{"weekday": d, "start": _hhmm(s), "end": _hhmm(e)} for d, s, e in joined]

    def _doctor(self, doctor_id: str) -> Doctor:
        for doctor in self.doctors:
            if doctor.id == doctor_id:
                return doctor
        raise Refused(404, "not_found")

    def _find_times(self, call_id: str, body: Json) -> tuple[int, Json]:
        self._live(call_id)
        if "doctorId" in body:
            doctors = [self._doctor(body["doctorId"])]
        else:
            doctors = [d for d in self.doctors if d.specialty == body["specialty"]]
        if not doctors:
            raise Refused(404, "not_found")
        try:
            return 200, self.times.answer(doctors, body["when"])
        except ValueError:
            raise Refused(400, "validation_failed") from None

    def _search(self, call_id: str, body: Json) -> tuple[int, Json]:
        call = self._live(call_id)
        if call["failed_searches"] >= 3:
            raise Refused(429, "too_many_searches")
        phone = clean_phone(body["phone"])
        found = [
            a
            for a in self.appointments.values()
            if a["patientPhone"] == phone
            and a["status"] == "booked"
            and names_match(body["name"], a["patientName"])
            and datetime.fromisoformat(a["startsAt"]) > self.now
        ]
        found.sort(key=lambda a: a["startsAt"])
        call["matched"] |= {a["id"] for a in found}
        call["failed_searches"] += not found
        return 200, {"appointments": [{"appointmentId": a["id"], "slot": self._slot_of(a)} for a in found]}

    def _slot_of(self, appointment: Json) -> Json:
        return self.times.slot(
            self._doctor(appointment["doctorId"]),
            datetime.fromisoformat(appointment["startsAt"]).astimezone(CAIRO),
        )

    def _check_time(self, doctor: Doctor, start: datetime, ignore: str = "") -> None:
        original = self.appointments.pop(ignore, None)
        try:
            reason = self.times.reason(doctor, start)
        finally:
            if original:
                self.appointments[ignore] = original
        if reason:
            self._refuse_time(doctor, start, reason)

    def _refuse_time(self, doctor: Doctor, start: datetime, reason: str) -> None:
        near = self.times.closest([doctor], start, start.date() + timedelta(days=14))
        raise Refused(
            409, "slot_unavailable", reason=reason, alternatives=[self.times.slot(d, s) for d, s in near]
        )

    def _supersede(self, call_id: str) -> None:
        for proposal in self.proposals.values():
            if proposal["call"] == call_id and proposal["status"] == "pending":
                proposal["status"] = "superseded"

    def _own(self, call: Json, appointment_id: str) -> Json:
        if appointment_id not in call["matched"]:
            raise Refused(404, "not_found")
        appointment = self.appointments[appointment_id]
        if appointment["status"] == "cancelled":
            raise Refused(409, "appointment_cancelled")
        if datetime.fromisoformat(appointment["startsAt"]) <= self.now:
            raise Refused(409, "appointment_in_past")
        return appointment

    def _propose(self, call_id: str, body: Json) -> tuple[int, Json]:
        call = self._live(call_id)
        if call["callback"] and call["callback"]["reason"] == "emergency":
            raise Refused(409, "emergency_call")
        self._supersede(call_id)
        proposal = {"id": str(uuid4()), "call": call_id, "status": "pending", **body}
        proposal["expires"] = self.now + timedelta(minutes=5)
        if body["kind"] == "book":
            doctor, start = (
                self._doctor(body["doctorId"]),
                datetime.fromisoformat(body["startsAt"]).astimezone(CAIRO),
            )
            proposal["patientPhone"] = clean_phone(body["patientPhone"])
            self._check_time(doctor, start)
            digits = " ".join(proposal["patientPhone"])
            name = body["patientName"].strip()
            ar = f"هحجز لحضرتك عند {doctor.name_ar} {label(start, 'ar')}، باسم {name}، ورقم الموبايل {digits}. أأكد الحجز؟"
            en = (
                f"I will book you with {doctor.name_en} on {label(start, 'en')}, for {name}, "
                f"mobile number {digits}. Shall I confirm?"
            )
        else:
            appointment = self._own(call, body["appointmentId"])
            old = self._slot_of(appointment)
            proposal["was"] = (appointment["doctorId"], appointment["startsAt"])
            if body["kind"] == "cancel":
                ar = f"هلغي ميعاد حضرتك عند {old['doctorNameAr']} {old['labelAr']}. أأكد الإلغاء؟"
                en = f"I will cancel your appointment with {old['doctorNameEn']} on {old['labelEn']}. Shall I confirm?"
            else:
                doctor, start = (
                    self._doctor(body["doctorId"]),
                    datetime.fromisoformat(body["startsAt"]).astimezone(CAIRO),
                )
                if doctor.id == appointment["doctorId"] and start == datetime.fromisoformat(
                    appointment["startsAt"]
                ):
                    raise Refused(409, "same_slot")
                self._check_time(doctor, start, appointment["id"])
                ar = f"هنقل ميعاد حضرتك من {old['labelAr']} إلى {label(start, 'ar')} عند {doctor.name_ar}. أأكد التغيير؟"
                en = f"I will move your appointment from {old['labelEn']} to {label(start, 'en')} with {doctor.name_en}. Shall I confirm?"
        self.proposals[proposal["id"]] = proposal
        return 201, {
            "proposalId": proposal["id"], "kind": body["kind"], "readBackAr": ar, "readBackEn": en,
            "expiresAt": proposal["expires"].isoformat(),
        }  # fmt: skip

    def _confirm(self, call_id: str, proposal_id: str, body: Json) -> tuple[int, Json]:
        proposal = self.proposals.get(proposal_id)
        if call_id not in self.calls:
            raise Refused(404, "call_not_found")
        if proposal is None or proposal["call"] != call_id:
            raise Refused(404, "not_found")
        if proposal["status"] == "confirmed":
            return 200, self._confirmed(proposal)
        call = self._live(call_id)
        if call["callback"] and call["callback"]["reason"] == "emergency":
            raise Refused(409, "emergency_call")
        if proposal["status"] == "superseded":
            raise Refused(409, "proposal_closed")
        if self.now >= proposal["expires"]:
            raise Refused(409, "proposal_expired")
        if body["callerTurn"] <= proposal["callerTurn"]:
            raise Refused(409, "confirm_needs_new_turn")
        if proposal["kind"] != "book":
            appointment = self.appointments[proposal["appointmentId"]]
            if (appointment["doctorId"], appointment["startsAt"]) != proposal["was"] or appointment[
                "status"
            ] != "booked":
                raise Refused(409, "appointment_changed")
        if proposal["kind"] != "cancel":
            doctor = self._doctor(proposal["doctorId"])
            start = datetime.fromisoformat(proposal["startsAt"]).astimezone(CAIRO)
            self._check_time(doctor, start, proposal.get("appointmentId", ""))
        if proposal["kind"] == "book":
            saved = self.add_appointment(
                doctor, start, proposal["patientName"].strip(), proposal["patientPhone"], "ai"
            )
            proposal["appointmentId"] = saved["id"]
            call["matched"].add(saved["id"])
        elif proposal["kind"] == "cancel":
            appointment["status"] = "cancelled"
        else:
            slot = self.times.slot(doctor, start)
            appointment.update(
                {k: slot[k] for k in ("doctorId", "doctorNameAr", "doctorNameEn", "startsAt", "endsAt")}
            )
        proposal["status"] = "confirmed"
        call["confirmed"].append(proposal)
        return 200, self._confirmed(proposal)

    def _confirmed(self, proposal: Json) -> Json:
        appointment = self.appointments[proposal["appointmentId"]]
        slot = self._slot_of(appointment)
        return {
            "kind": proposal["kind"], "appointment": appointment, "labelAr": slot["labelAr"], "labelEn": slot["labelEn"],
        }  # fmt: skip

    def _hand_over(self, call_id: str, body: Json) -> tuple[int, Json]:
        call = self._live(call_id)
        name, phone = body.get("name"), body.get("phone")
        name = name.strip() if name and 2 <= len(name.strip()) <= 80 else None
        try:
            phone = clean_phone(phone) if phone else None
        except Refused:
            phone = None
        old = call["callback"]
        if old is None:
            call["callback"] = {
                "id": str(uuid4()), "callId": call_id, "reason": body["reason"], "name": name, "phone": phone,
                "summary": body["summary"][:1000], "status": "new", "createdAt": self.now.isoformat(),
            }  # fmt: skip
        else:
            old.update(name=name or old["name"], phone=phone or old["phone"], summary=body["summary"][:1000])
            if old["reason"] != "emergency":
                old["reason"] = body["reason"]
        if body["reason"] == "emergency":
            self._supersede(call_id)
        return (201 if old is None else 200), dict(call["callback"])

    def _end(self, call_id: str, body: Json) -> tuple[int, Json]:
        if call_id not in self.calls:
            raise Refused(404, "call_not_found")
        call = self.calls[call_id]
        if not call["ended"]:
            call["ended"] = {**body, "at": self.now, "result": self._result(call, body["endReason"])}
        ended = call["ended"]
        confirmations = []
        words = {"book": "تم تأكيد حجزك", "reschedule": "تم نقل ميعادك", "cancel": "تم إلغاء ميعادك"}
        for proposal in {p["appointmentId"]: p for p in call["confirmed"]}.values():
            slot = self._slot_of(self.appointments[proposal["appointmentId"]])
            confirmations.append(
                {
                    "appointmentId": proposal["appointmentId"],
                    "textAr": f"{words[proposal['kind']]} عند {slot['doctorNameAr']} {slot['labelAr']}.",
                    "textEn": f"{proposal['kind']} {slot['doctorNameEn']} {slot['labelEn']}.",
                }
            )
        return 200, {
            "call": {
                "id": call_id, "startedAt": call["started"].isoformat(), "endedAt": ended["at"].isoformat(),
                "durationSeconds": int((ended["at"] - call["started"]).total_seconds()), "state": "ended",
                "result": ended["result"], "summary": ended["summary"],
            },
            "transcript": ended["transcript"], "callback": call["callback"], "confirmations": confirmations,
        }  # fmt: skip

    @staticmethod
    def _result(call: Json, end_reason: str) -> str:
        if call["callback"]:
            return "emergency" if call["callback"]["reason"] == "emergency" else "handed_over"
        if call["confirmed"]:
            return {"book": "booked", "reschedule": "rescheduled", "cancel": "cancelled"}[
                call["confirmed"][-1]["kind"]
            ]
        return {"error": "failed", "completed": "answered"}.get(end_reason, "abandoned")


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def moment(day: str, time: str) -> datetime:
    hour, minute = time.split(":")
    return at(date.fromisoformat(day), int(hour) * 60 + int(minute))
