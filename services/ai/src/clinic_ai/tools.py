"""The tools the model sees, and turning its words about time into the API's `when` object."""

from typing import Any

from .model import ToolSpec
from .textnorm import cut

Json = dict[str, Any]

SPECIALTIES = ["general", "orthodontics", "pediatric", "endodontics", "surgery"]
WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
WHICH = ["unspecified", "this", "next", "after_next"]
SIMPLE_DAYS = ["today", "tomorrow", "day_after_tomorrow", "any"]
DAY_KINDS = [*SIMPLE_DAYS, "in_days", "in_weeks", "weekday", "month_day"]
TIME_KINDS = ["any", "clock", "prayer", "period"]
MINUTE_PHRASES = [
    "five", "ten", "quarter", "third", "half_less_five", "half", "half_plus_five",
    "less_third", "less_quarter", "less_ten", "less_five",
]  # fmt: skip
PARTS = ["unspecified", "am", "pm", "dawn", "morning", "noon", "afternoon", "evening", "night"]
PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"]
PERIODS = ["morning", "noon", "afternoon", "evening", "night"]
RELATIONS = ["at", "after", "before"]
# `emergency` has its own tool and `not_understood` is counted in code.
CALLBACK_REASONS = ["caller_asked", "angry", "unanswered_question", "other"]
MAX_SAID = 200


class BadArguments(Exception):
    """The model sent something the tool cannot use. The text tells it what to fix."""


def _choice(values: list[str], description: str) -> Json:
    return {"type": "string", "enum": values, "description": description}


def _number(low: int, high: int, description: str) -> Json:
    return {"type": "integer", "minimum": low, "maximum": high, "description": description}


def _tool(name: str, description: str, properties: Json, required: list[str]) -> ToolSpec:
    return ToolSpec(name, description, {"type": "object", "properties": properties, "required": required})


_PICK = {"type": "integer", "description": "رقم الاختيار (choice) اللي رجع من find_times"}
_APPOINTMENT = {"type": "integer", "description": "رقم الميعاد (appointment) من find_my_appointments"}
_NAME = {"type": "string", "description": "اسم المريض زي ما المتصل قاله، بحروف عربية"}
_PHONE = {"type": "string", "description": "رقم الموبايل زي ما المتصل قاله"}


def tool_specs(doctor_codes: list[str]) -> list[ToolSpec]:
    find_times: Json = {
        "specialty": _choice(SPECIALTIES, "التخصص، لو المتصل محددش دكتور"),
        "day_kind": _choice(DAY_KINDS, "نوع اليوم زي ما اتقال. any لو متقالش"),
        "count": _number(1, 60, "عدد الأيام مع in_days، أو الأسابيع مع in_weeks"),
        "weekday": _choice(WEEKDAYS, "مع weekday بس"),
        "which": _choice(WHICH, "مع weekday بس: الخميس، الخميس ده، الخميس الجاي، الخميس اللي بعد الجاي"),
        "day_of_month": _number(1, 31, "مع month_day بس"),
        "month": _number(1, 12, "مع month_day، لو اتقال"),
        "time_kind": _choice(TIME_KINDS, "clock لساعة، prayer لصلاة، period لفترة، any لو متقالش"),
        "hour": _number(0, 23, "الساعة زي ما اتقالت، من غير تحويل لـ 24"),
        "minute": _number(0, 59, "الدقايق لو اتقالت برقم"),
        "minute_phrase": _choice(MINUTE_PHRASES, "ونص، وربع، إلا ربع... بدل minute"),
        "part": _choice(PARTS, "جزء اليوم زي ما اتقال. unspecified لو متقالش"),
        "relation": _choice(RELATIONS, "at في الوقت ده، after بعده، before قبله"),
        "prayer": _choice(PRAYERS, "مع prayer بس"),
        "period": _choice(PERIODS, "مع period بس"),
    }
    if doctor_codes:
        find_times["doctor"] = _choice(doctor_codes, "كود الدكتور، لو المتصل محدد دكتور. بدل specialty")
    return [
        _tool(
            "find_times",
            "يحوّل كلام المتصل عن اليوم والوقت لمواعيد حقيقية ويقول الفاضي. ابعت doctor أو specialty، واحد بس.",
            find_times,
            ["day_kind", "time_kind"],
        ),
        _tool(
            "choose_meaning",
            "بعد نتيجة ambiguous: المعنى اللي المتصل اختاره.",
            {"option": {"type": "integer", "description": "رقم option من النتيجة"}},
            ["option"],
        ),
        _tool(
            "prepare_booking",
            "يجهز حجز جديد ويقرا التفاصيل للمتصل. مش بيحجز.",
            {"choice": _PICK, "patient_name": _NAME, "patient_phone": _PHONE},
            ["choice", "patient_name", "patient_phone"],
        ),
        _tool(
            "find_my_appointments",
            "يدوّر على مواعيد المتصل نفسه بالرقم والاسم مع بعض.",
            {"patient_name": _NAME, "patient_phone": _PHONE},
            ["patient_name", "patient_phone"],
        ),
        _tool(
            "prepare_move",
            "يجهز نقل ميعاد لوقت جديد ويقرا التفاصيل للمتصل. مش بينقل.",
            {"appointment": _APPOINTMENT, "choice": _PICK},
            ["appointment", "choice"],
        ),
        _tool(
            "prepare_cancel",
            "يجهز إلغاء ميعاد ويقرا التفاصيل للمتصل. مش بيلغي.",
            {"appointment": _APPOINTMENT},
            ["appointment"],
        ),
        _tool("read_back_again", "يقرا آخر تفاصيل متجهزة تاني ويستنى الموافقة.", {}, []),
        _tool(
            "request_callback",
            "يبلّغ الاستقبال يكلم المتصل، أو يحدّث الطلب بالاسم والرقم.",
            {
                "reason": _choice(CALLBACK_REASONS, "السبب"),
                "summary": {"type": "string", "description": "المتصل عايز إيه، في جملة بالعربي"},
                "name": {"type": "string", "description": "الاسم لو اتقال"},
                "phone": {"type": "string", "description": "الرقم لو اتقال"},
            },
            ["reason", "summary"],
        ),
        _tool("report_emergency", "احتمال حالة طارئة أو خطر على حياة حد. استخدمها فورًا.", {}, []),
        _tool("not_understood", "كلام المتصل مش مفهوم خالص.", {}, []),
        _tool("end_call", "المتصل خلص. النظام بيقول مع السلامة.", {}, []),
    ]


def build_when(args: Json, said: str) -> Json:
    """`said` is the caller's real message, filled in by code."""
    return {"said": cut(said, MAX_SAID) or "-", "day": _day(args), "time": _time(args)}


def _one_of(args: Json, name: str, allowed: list[str], default: str | None = None) -> str:
    value = args.get(name)
    if value in (None, "") and default is not None:
        return default
    if value not in allowed:
        raise BadArguments(f"{name} لازم يكون واحد من: {', '.join(allowed)}")
    return str(value)


def whole_number(args: Json, name: str, low: int = 1, high: int = 1_000_000) -> int:
    value = args.get(name)
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise BadArguments(f"{name} لازم يكون رقم من {low} لـ {high}")
    return value


def _day(args: Json) -> Json:
    kind = _one_of(args, "day_kind", DAY_KINDS)
    if kind in ("in_days", "in_weeks"):
        return {"kind": kind, "count": whole_number(args, "count", 1, 60 if kind == "in_days" else 8)}
    if kind == "weekday":
        weekday = WEEKDAYS.index(_one_of(args, "weekday", WEEKDAYS))
        return {"kind": kind, "weekday": weekday, "which": _one_of(args, "which", WHICH, "unspecified")}
    if kind == "month_day":
        day: Json = {"kind": kind, "day": whole_number(args, "day_of_month", 1, 31)}
        if args.get("month") is not None:
            day["month"] = whole_number(args, "month", 1, 12)
        return day
    return {"kind": kind}


def _time(args: Json) -> Json:
    kind = _one_of(args, "time_kind", TIME_KINDS)
    if kind == "any":
        return {"kind": "any"}
    if kind == "period":
        return {"kind": kind, "period": _one_of(args, "period", PERIODS)}
    relation = _one_of(args, "relation", RELATIONS, "at")
    if kind == "prayer":
        return {"kind": kind, "prayer": _one_of(args, "prayer", PRAYERS), "relation": relation}
    clock: Json = {"kind": kind, "hour": whole_number(args, "hour", 0, 23)}
    if args.get("minute_phrase"):
        # Models often send minute 0 next to a phrase. The contract refuses both together.
        if args.get("minute"):
            raise BadArguments("ابعت minute أو minute_phrase، واحد بس")
        clock["minutePhrase"] = _one_of(args, "minute_phrase", MINUTE_PHRASES)
    elif args.get("minute") is not None:
        clock["minute"] = whole_number(args, "minute", 0, 59)
    clock["part"] = _one_of(args, "part", PARTS, "unspecified")
    clock["relation"] = relation
    return clock


def text_argument(args: Json, name: str) -> str:
    value = args.get(name)
    return value.strip() if isinstance(value, str) else ""
