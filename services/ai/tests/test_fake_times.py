"""The fake must give the answers of section 6.4, or the other tests prove little."""

from datetime import datetime
from typing import Any

import pytest
from contract import ROOT
from fake_api import MONA, NEW, FakeApi
from fake_times import CAIRO


def _rows() -> list[list[str]]:
    text = (ROOT / "docs" / "ARCHITECTURE.md").read_text(encoding="utf-8")
    table = text.split("<!-- examples:start -->")[1].split("<!-- examples:end -->")[0]
    return [[c.strip() for c in line.strip("|").split("|")] for line in table.strip().splitlines()[2:]]


def _day(words: list[str]) -> dict[str, Any]:
    match words:
        case ["weekday", number, which]:
            return {"kind": "weekday", "weekday": int(number), "which": which}
        case ["month_day", number]:
            return {"kind": "month_day", "day": int(number)}
        case [kind, number]:
            return {"kind": kind, "count": int(number)}
        case _:
            return {"kind": words[0]}


def _time(words: list[str]) -> dict[str, Any]:
    if words[0] == "any":
        return {"kind": "any"}
    if words[0] == "clock":
        time: dict[str, Any] = {
            "kind": "clock",
            "hour": int(words[1]),
            "part": "unspecified",
            "relation": "at",
        }
        for word in words[2:]:
            time["minutePhrase" if word.startswith(("half", "less")) else "part"] = word
        return time
    return {"kind": "prayer", "prayer": words[0], "relation": words[1]}


def _short(answer: dict[str, Any]) -> str:
    parts = [answer["status"]]
    if answer["status"] == "ambiguous":
        parts.append(answer["about"])
        key = "day" if answer["about"] == "day" else "time"
        options = [o["when"][key]["date" if key == "day" else "part"] for o in answer["options"]]
        return " ".join(parts) + " " + ", ".join(options)
    if "reason" in answer:
        parts.append(answer["reason"])
    slots = ", ".join(s["startsAt"][:16].replace("T", " ") for s in answer["slots"])
    return " ".join([*parts, slots]).strip()


@pytest.mark.parametrize("row", _rows(), ids=lambda row: row[0])
def test_architecture_example(row: list[str]) -> None:
    _, now, doctor, day, time, expected = row
    api = FakeApi(now=datetime.fromisoformat(now).replace(tzinfo=CAIRO))
    api.times._holidays = {datetime(2027, 1, 9).date()}
    when = {"said": "x", "day": _day(day.split()), "time": _time(time.split())}
    assert _short(api.times.answer([MONA if doctor == "mona" else NEW], when)) == expected


def test_all_examples_are_read() -> None:
    assert len(_rows()) == 27
