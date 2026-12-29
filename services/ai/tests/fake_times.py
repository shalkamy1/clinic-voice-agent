"""Section 6 of the architecture, just enough of it for the tests.

It is checked against the examples in section 6.4. It is not the real thing: apps/api owns the rules, and
prayer times here are fixed values for the end of December.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

Json = dict[str, Any]
CAIRO = ZoneInfo("Africa/Cairo")
REASONS = ["past", "too_far", "holiday", "doctor_off", "outside_hours", "not_a_start_time", "taken"]
MINUTES = {
    "five": 5, "ten": 10, "quarter": 15, "third": 20, "half_less_five": 25, "half": 30, "half_plus_five": 35,
    "less_third": -20, "less_quarter": -15, "less_ten": -10, "less_five": -5,
}  # fmt: skip
PERIODS = {
    "morning": (360, 720),
    "noon": (720, 900),
    "afternoon": (900, 1020),
    "evening": (1020, 1200),
    "night": (1200, 1440),
}
PRAYERS = {"fajr": 316, "dhuhr": 717, "asr": 887, "maghrib": 1024, "isha": 1106}
WEEKDAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
MONTHS_AR = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split()


def weekday_of(day: date) -> int:
    return (day.weekday() + 1) % 7


def at(day: date, minutes: int) -> datetime:
    day += timedelta(days=minutes // 1440)
    return datetime(day.year, day.month, day.day, minutes % 1440 // 60, minutes % 60, tzinfo=CAIRO)


def time_label(moment: datetime, language: str) -> str:
    hour = (moment.hour - 1) % 12 + 1
    if language == "en":
        return f"{hour}:{moment:%M} {'AM' if moment.hour < 12 else 'PM'}"
    part = "صباحًا" if moment.hour < 12 else "ظهرًا" if moment.hour == 12 else "مساءً"
    return f"{hour}:{moment:%M} {part}"


def day_label(day: date, language: str) -> str:
    if language == "en":
        return f"{day:%A} {day.day} {day:%B}"
    return f"{WEEKDAYS_AR[weekday_of(day)]} {day.day} {MONTHS_AR[day.month - 1]}"


def label(moment: datetime, language: str) -> str:
    joiner = "at" if language == "en" else "الساعة"
    return f"{day_label(moment.date(), language)} {joiner} {time_label(moment, language)}"


@dataclass
class Doctor:
    id: str
    name_ar: str
    name_en: str
    specialty: str
    minutes: int
    hours: list[tuple[int, int, int]]  # weekday, start, end in minutes


@dataclass(frozen=True)
class _Ask:
    """A wanted time on one date: one start, or a window."""

    start: int
    end: int | None = None
    from_end: bool = False


class Times:
    def __init__(
        self,
        now: Callable[[], datetime],
        holidays: set[date],
        taken: Callable[[str, datetime, datetime], bool],
    ):
        self._now = now
        self._holidays = holidays
        self._taken = taken

    # --- Section 5 ---

    def starts(self, doctor: Doctor, day: date) -> list[datetime]:
        if day in self._holidays:
            return []
        return [
            at(day, minute)
            for weekday, start, end in sorted(doctor.hours)
            if weekday == weekday_of(day)
            for minute in range(start, end - doctor.minutes + 1, doctor.minutes)
        ]

    def reason(self, doctor: Doctor, moment: datetime) -> str | None:
        day, minute = moment.date(), moment.hour * 60 + moment.minute
        if moment <= self._now():
            return "past"
        closed = self._closed(doctor, day)
        if closed:
            return closed
        ranges = [(s, e) for w, s, e in doctor.hours if w == weekday_of(day)]
        if not any(s <= minute and minute + doctor.minutes <= e for s, e in ranges):
            return "outside_hours"
        if moment not in self.starts(doctor, day):
            return "not_a_start_time"
        return "taken" if self._taken(doctor.id, moment, moment + timedelta(minutes=doctor.minutes)) else None

    def _closed(self, doctor: Doctor, day: date) -> str | None:
        if day > self._now().date() + timedelta(days=60):
            return "too_far"
        if day in self._holidays:
            return "holiday"
        return None if any(w == weekday_of(day) for w, _, _ in doctor.hours) else "doctor_off"

    def free(self, doctor: Doctor, day: date) -> list[datetime]:
        return [s for s in self.starts(doctor, day) if self.reason(doctor, s) is None]

    def closest(self, doctors: list[Doctor], wanted: datetime, until: date) -> list[tuple[Doctor, datetime]]:
        first = self._now().date()
        found = [
            (abs(s - wanted), s, position, doctor)
            for position, doctor in enumerate(doctors)
            for offset in range((until - first).days + 1)
            for s in self.free(doctor, first + timedelta(days=offset))
        ]
        return self._two([(doctor, s) for _, s, _, doctor in sorted(found, key=lambda f: f[:3])])

    @staticmethod
    def _two(found: list[tuple[Doctor, datetime]]) -> list[tuple[Doctor, datetime]]:
        picked: list[tuple[Doctor, datetime]] = []
        for doctor, start in found:
            if len(picked) < 2 and all(start != other for _, other in picked):
                picked.append((doctor, start))
        return sorted(picked, key=lambda p: p[1])

    def slot(self, doctor: Doctor, start: datetime) -> Json:
        return {
            "doctorId": doctor.id,
            "doctorNameAr": doctor.name_ar,
            "doctorNameEn": doctor.name_en,
            "startsAt": start.isoformat(),
            "endsAt": (start + timedelta(minutes=doctor.minutes)).isoformat(),
            "labelAr": label(start, "ar"),
            "labelEn": label(start, "en"),
        }

    def _slots(self, found: list[tuple[Doctor, datetime]]) -> list[Json]:
        return [self.slot(doctor, start) for doctor, start in found]

    # --- Section 6 ---

    def answer(self, doctors: list[Doctor], when: Json) -> Json:
        if when["day"]["kind"] == "any":
            return self._any_day(doctors, when)
        days = self._days(doctors, when)
        if len(days) == 2:
            options = [
                {
                    "labelAr": day_label(d, "ar"),
                    "labelEn": day_label(d, "en"),
                    "when": {**when, "day": {"kind": "exact_date", "date": d.isoformat()}},
                }
                for d in days
            ]
            return {"status": "ambiguous", "about": "day", "options": options}
        day = days[0]
        asks = self._asks(when["time"])
        fitting = [a for a in asks if self._fits(doctors, day, a)] if len(asks) == 2 else asks
        if len(fitting) == 2:
            return self._ask_time(when, day)
        return self._one(doctors, day, fitting[0] if fitting else asks[1])

    def _ask_time(self, when: Json, day: date) -> Json:
        options = []
        for part, ask in zip(("am", "pm"), self._asks(when["time"]), strict=True):
            moment = at(day, ask.start if not ask.from_end else ask.end or 0)
            options.append(
                {
                    "labelAr": time_label(moment, "ar"),
                    "labelEn": time_label(moment, "en"),
                    "when": {**when, "time": {**when["time"], "part": part}},
                }
            )
        return {"status": "ambiguous", "about": "time", "options": options}

    def _one(self, doctors: list[Doctor], day: date, ask: _Ask) -> Json:
        wanted = at(day, ask.end if ask.from_end and ask.end is not None else ask.start)
        if ask.end is None:
            for doctor in doctors:
                if self.reason(doctor, wanted) is None:
                    return {"status": "available", "slots": [self.slot(doctor, wanted)]}
        else:
            found = self._free_in(doctors, day, ask)
            if found:
                found.sort(key=lambda p: abs(p[1] - wanted))
                return {"status": "options", "slots": self._slots(self._two(found))}
        reasons = [self._why(doctor, day, ask) for doctor in doctors]
        until = wanted.date() + timedelta(days=14)
        return {
            "status": "unavailable",
            "reason": max(reasons, key=REASONS.index),
            "slots": self._slots(self.closest(doctors, wanted, until)),
        }

    def _any_day(self, doctors: list[Doctor], when: Json) -> Json:
        today = self._now().date()
        dates = [today + timedelta(days=n) for n in range(15)]
        asks = self._asks(when["time"])
        if len(asks) == 2:
            fitting = [a for a in asks if any(self._fits(doctors, d, a) for d in dates)]
            if len(fitting) == 2:
                return self._ask_time(when, today)
            asks = fitting or asks[1:]
        ask = asks[0]
        found = []
        for day in dates:
            if ask.end is None:
                found += [
                    (d, at(day, ask.start)) for d in doctors if self.reason(d, at(day, ask.start)) is None
                ]
            else:
                found += sorted(self._free_in(doctors, day, ask), key=lambda p: p[1])
        if found:
            return {"status": "options", "slots": self._slots(self._two(found))}
        reasons = [self._why(doctor, day, ask) for doctor in doctors for day in dates]
        closest = self.closest(doctors, self._now(), dates[-1])
        return {
            "status": "unavailable",
            "reason": max(reasons, key=REASONS.index),
            "slots": self._slots(closest),
        }

    def _free_in(self, doctors: list[Doctor], day: date, ask: _Ask) -> list[tuple[Doctor, datetime]]:
        assert ask.end is not None
        low, high = at(day, ask.start), at(day, ask.end)
        return [(d, s) for d in doctors for s in self.free(d, day) if low <= s < high]

    def _fits(self, doctors: list[Doctor], day: date, ask: _Ask) -> bool:
        for doctor in doctors:
            if ask.end is None:
                if self.reason(doctor, at(day, ask.start)) in (None, "taken", "not_a_start_time"):
                    return True
            elif not self._closed(doctor, day):
                low, high = at(day, ask.start), at(day, ask.end)
                if any(low <= s < high and s > self._now() for s in self.starts(doctor, day)):
                    return True
        return False

    def _why(self, doctor: Doctor, day: date, ask: _Ask) -> str:
        if ask.end is None:
            return self.reason(doctor, at(day, ask.start)) or "taken"
        if at(day, ask.end) <= self._now():
            return "past"
        closed = self._closed(doctor, day)
        if closed:
            return closed
        inside = [s for s in self.starts(doctor, day) if at(day, ask.start) <= s < at(day, ask.end)]
        if not inside:
            return "outside_hours"
        return "taken" if any(s > self._now() for s in inside) else "past"

    def _days(self, doctors: list[Doctor], when: Json) -> list[date]:
        day, now = when["day"], self._now()
        today, kind = now.date(), day["kind"]
        plus = {
            "tomorrow": 1,
            "day_after_tomorrow": 2,
            "in_days": day.get("count"),
            "in_weeks": 7 * day.get("count", 0),
        }
        if kind == "today":
            return [today]
        if kind in plus:
            target = today + timedelta(days=plus[kind] or 0)
            return [target - timedelta(days=1), target] if now.hour < 4 else [target]
        if kind == "exact_date":
            return [date.fromisoformat(day["date"])]
        if kind == "month_day":
            for offset in range(1500):
                target = today + timedelta(days=offset)
                if target.day == day["day"] and target.month == day.get("month", target.month):
                    return [target]
            raise ValueError("no such date")
        following = today + timedelta(days=(day["weekday"] - weekday_of(today) - 1) % 7 + 1)
        week = timedelta(days=7)
        if day["which"] in ("unspecified", "this"):
            if day["weekday"] == weekday_of(today) and self._still_possible(today, when["time"]):
                return [today] if day["which"] == "this" else [today, following]
            return [following]
        saturday = today - timedelta(days=(weekday_of(today) + 1) % 7)
        this_week = following < saturday + week
        first = following if day["which"] == "next" else following + week
        return [first, first + week] if this_week else [first]

    def _still_possible(self, today: date, time: Json) -> bool:
        return any(at(today, a.end if a.end is not None else a.start) > self._now() for a in self._asks(time))

    def _asks(self, time: Json) -> list[_Ask]:
        kind = time["kind"]
        if kind == "any":
            return [_Ask(0, 1440)]
        if kind == "period":
            return [_Ask(*PERIODS[time["period"]])]
        relation = time["relation"]
        if kind == "prayer":
            prayer = PRAYERS[time["prayer"]]
            if relation == "at":
                return [_Ask(prayer - 30, prayer + 30)]
            if relation == "before":
                return [_Ask(prayer - 120, prayer, from_end=True)]
            ends = {
                "fajr": 720,
                "dhuhr": PRAYERS["asr"],
                "asr": PRAYERS["maghrib"],
                "maghrib": PRAYERS["isha"],
                "isha": 1440,
            }
            return [_Ask(prayer, ends[time["prayer"]])]
        minutes = time.get("minute", MINUTES.get(time.get("minutePhrase", ""), 0))
        asks = []
        for hour in self._hours(time["hour"], time["part"]):
            start = hour * 60 + minutes
            if hour != 24:
                start %= 1440
            if relation == "at":
                asks.append(_Ask(start))
            elif relation == "after":
                asks.append(_Ask(start, min(start + 180, 1440)))
            else:
                asks.append(_Ask(max(start - 180, 0), start, from_end=True))
        return asks

    @staticmethod
    def _hours(hour: int, part: str) -> list[int]:
        if hour == 0 or hour > 12:
            return [hour]
        h12 = hour % 12
        if part in ("evening", "night") and hour == 12:
            return [24]
        return {
            "am": [h12],
            "dawn": [h12],
            "pm": [h12 + 12],
            "afternoon": [h12 + 12],
            "evening": [h12 + 12],
            "morning": [hour],
            "noon": [11 if hour == 11 else h12 + 12],
            "night": [h12 + 12 if 5 <= hour <= 11 else h12],
            "unspecified": [h12, h12 + 12],
        }[part]


def clock_minutes(value: str) -> int:
    match = re.fullmatch(r"(\d\d):(\d\d)", value)
    assert match
    return int(match[1]) * 60 + int(match[2])
