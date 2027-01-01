"""Plays one call for the browser tests: the real typed chat and API, with a scripted model and caller."""

import argparse
import asyncio
import sys
import time
from collections.abc import Sequence
from uuid import UUID

from real import API_URL, KEY
from scripted import ScriptedModel, Step, use

from clinic_ai.api import ApiClient
from clinic_ai.chat import Line, run_call
from clinic_ai.model import Item, ModelTurn

NAME, PHONE = "رانيا عادل", "01055555555"
TOMORROW_530 = use(
    "find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=5, minute_phrase="half"
)
TODAY_600 = use(
    "find_times", doctor="d1", day_kind="today", time_kind="clock", hour=6, part="evening"
)
TOMORROW_630 = use(
    "find_times", doctor="d1", day_kind="tomorrow", time_kind="clock", hour=6, minute_phrase="half"
)
MINE = use("find_my_appointments", patient_name=NAME, patient_phone=PHONE)
BOOK = use("prepare_booking", choice=1, patient_name=NAME, patient_phone=PHONE)

CALLS: dict[str, tuple[list[str], list[Step]]] = {
    "book": (["عايزة د. منى بكرة خمسة ونص، رانيا عادل 01055555555", "أيوه"], [TOMORROW_530, BOOK]),
    "book_today": (["عايزة د. منى النهارده ستة بالليل، رانيا عادل 01055555555", "أيوه"], [TODAY_600, BOOK]),
    "move": (
        ["عايزة أنقل ميعادي لستة ونص، رانيا عادل 01055555555", "أيوه"],
        [MINE, TOMORROW_630, use("prepare_move", appointment=1, choice=1)],
    ),
    "cancel": (
        ["عايزة ألغي ميعادي، رانيا عادل 01055555555", "أيوه"],
        [MINE, use("prepare_cancel", appointment=1)],
    ),
    "person": (["عايز أكلم موظف، رقمي 01066666666"], []),
    "emergency": (["ابني وقع وسنانه بتنزف ومش بيقف، رقمي 01077777777"], []),
    "price": (["الكشف بكام؟"], []),
}


async def main(clinic_id: UUID, name: str) -> int:
    says, steps = CALLS[name]
    model = ScriptedModel(*steps)
    if name == "price":

        def answer(_: Sequence[Item]) -> ModelTurn:
            rows = model.instructions[-1].splitlines()
            return ModelTurn(
                text=f"الكشف بـ {next(r for r in rows if r.startswith('- كشف')).rsplit(' ', 1)[1]} جنيه."
            )

        model.steps = [answer]
    left = list(says)

    async def read(_: float) -> Line | None:
        return Line(left.pop(0), time.perf_counter()) if left else None

    api = ApiClient(API_URL, KEY)
    try:
        return await run_call(api, model, clinic_id, read, print)
    finally:
        await api.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("clinic_id", type=UUID)
    parser.add_argument("name", choices=CALLS)
    chosen = parser.parse_args()
    sys.exit(asyncio.run(main(chosen.clinic_id, chosen.name)))
