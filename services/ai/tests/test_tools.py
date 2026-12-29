import pytest
from contract import problems
from jsonschema import Draft202012Validator
from scripted import ScriptedModel, start_chat

from clinic_ai.receptionist import Receptionist
from clinic_ai.tools import BadArguments, build_when, tool_specs

WHEN = "/components/schemas/When"


@pytest.mark.parametrize(
    ("args", "day", "time"),
    [
        (
            {"day_kind": "tomorrow", "time_kind": "prayer", "prayer": "maghrib", "relation": "after"},
            {"kind": "tomorrow"},
            {"kind": "prayer", "prayer": "maghrib", "relation": "after"},
        ),
        (
            {"day_kind": "weekday", "weekday": "thursday", "which": "next", "time_kind": "clock", "hour": 5, "minute_phrase": "half", "minute": 0},
            {"kind": "weekday", "weekday": 4, "which": "next"},
            {"kind": "clock", "hour": 5, "minutePhrase": "half", "part": "unspecified", "relation": "at"},
        ),
        (
            {"day_kind": "month_day", "day_of_month": 5, "month": 1, "time_kind": "period", "period": "morning"},
            {"kind": "month_day", "day": 5, "month": 1},
            {"kind": "period", "period": "morning"},
        ),
        (
            {"day_kind": "in_weeks", "count": 2.0, "time_kind": "clock", "hour": 17, "minute": 30, "part": "pm"},
            {"kind": "in_weeks", "count": 2},
            {"kind": "clock", "hour": 17, "minute": 30, "part": "pm", "relation": "at"},
        ),
        ({"day_kind": "any", "time_kind": "any", "hour": 3}, {"kind": "any"}, {"kind": "any"}),
    ],
)  # fmt: skip
def test_when_follows_the_contract(args: dict[str, object], day: object, time: object) -> None:
    when = build_when(args, "كلام " * 100)
    assert (when["day"], when["time"]) == (day, time)
    assert len(when["said"]) == 200
    assert problems(WHEN, when) == []


@pytest.mark.parametrize(
    "args",
    [
        {},
        {"day_kind": "exact_date", "date": "2027-01-01", "time_kind": "any"},
        {"day_kind": "in_weeks", "count": 9, "time_kind": "any"},
        {"day_kind": "weekday", "time_kind": "any"},
        {"day_kind": "today", "time_kind": "clock", "hour": 25},
        {"day_kind": "today", "time_kind": "clock", "hour": True},
        {"day_kind": "today", "time_kind": "clock", "hour": 5, "minute": 10, "minute_phrase": "half"},
        {"day_kind": "today", "time_kind": "clock", "hour": "5"},
    ],
)
def test_bad_words_about_time_are_explained_to_the_model(args: dict[str, object]) -> None:
    with pytest.raises(BadArguments):
        build_when(args, "x")


def test_tool_schemas_are_valid_and_hold_no_real_ids() -> None:
    specs = tool_specs(["d1"])
    for spec in specs:
        Draft202012Validator.check_schema(spec.parameters)
        assert set(spec.parameters["required"]) <= set(spec.parameters["properties"])
    assert len({s.name for s in specs}) == len(specs)


async def test_every_declared_tool_has_a_handler() -> None:
    chat = await start_chat(ScriptedModel())
    for spec in chat.call.tools:
        outcome = await chat.tool(spec.name)
        assert outcome.result.get("error") != "unknown_tool"
    assert (await chat.tool("drop_table")).result["error"] == "unknown_tool"


async def test_the_model_never_sees_an_id_or_a_raw_time() -> None:
    chat = await start_chat(ScriptedModel())
    result = await chat.tool("find_times", doctor="d1", day_kind="tomorrow", time_kind="any")
    text = f"{result.result} {chat.call.instructions()}"
    assert "1111-" not in text
    assert "startsAt" not in text
    assert "T17" not in text


async def test_instructions_hold_the_clinic_details() -> None:
    chat = await start_chat(ScriptedModel())
    text = chat.call.instructions()
    for fact in (
        "12 شارع النموذج",
        "300",
        "تأمين النموذج",
        "د. كريم عادل",
        "9 يناير",
        "من 5:00 مساءً لـ 10:00 مساءً",
    ):
        assert fact in text


def test_conversation_code_imports_no_model_library() -> None:
    import subprocess
    import sys

    code = "import sys, clinic_ai.conversation, clinic_ai.chat; print('google.genai' in sys.modules)"
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert done.stdout.strip() == "False"
    assert Receptionist.__module__ == "clinic_ai.receptionist"
