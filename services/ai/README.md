# AI service

The clinic's receptionist, by voice and by typing. It talks to a model, asks the API for everything about the clinic, and never touches the database. The contract is `docs/openapi.yaml`, and the behaviour is in `docs/ARCHITECTURE.md`.

## Run

```
uv sync
copy .env.example .env      # then fill in AI_SERVICE_KEY and GOOGLE_API_KEY
uv run python -m clinic_ai.voice_server                 # calls from the patient page of the website
uv run python -m clinic_ai.chat --clinic-id <uuid>      # the same receptionist in the terminal
```

Without `GOOGLE_API_KEY` both say so and exit. In the terminal, type `/end` to leave.

## Check

```
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest               # needs no key and no network
uv run pytest -m live       # the real Gemini model, only with GOOGLE_API_KEY
```

`tests/live/situations.py` holds the written situations with their correct endings, and the attempts to change the rules. The results with the real model are in `docs/QA_REPORT.md`. The other tests use a scripted model: they prove the code around the model, not that Gemini understands Egyptian Arabic.

The fake API in `tests/fake_api.py` checks every request and answer against `docs/openapi.yaml`, and its times against the examples in section 6.4 of the architecture.

## Parts

| File | Job |
| --- | --- |
| `receptionist.py` | One call: its state, the rules, the tools, handing over, the end. Knows no model |
| `rules.py` | Emergency words, asking for a person, a clear yes, phone numbers |
| `speech_check.py` | Refuses a model sentence that says something was booked, moved or cancelled (only code says that), promises a callback nobody saved, has an unknown time, date, price or number, names a medicine, says a symptom is normal, repeats the model's own thoughts, or answers an English caller in Arabic |
| `prompt.py` | The instructions in Egyptian Arabic, and the clinic's details |
| `phrases.py` | Every sentence that code says by itself |
| `tools.py` | The tools the model sees, and the `when` object |
| `summary.py` | One sentence from the model, after the facts that code writes |
| `conversation.py` | One caller message in, one reply out, for typing and voice |
| `model.py`, `gemini.py` | The model interface, and Gemini behind it |
| `api.py` | The `/v1/ai` requests and their retries |
| `chat.py` | A typed call, and the terminal |
| `voice.py` | A spoken call: who speaks when, interruptions, silence |
| `ears.py`, `mouth.py` | Hearing and speaking, with Gemini behind them |
| `voice_server.py` | The WebSocket for the patient page |

The model has no tool to confirm. Code confirms, only when the read-back is the last thing the caller was told and the next message is a plain yes, and code then says that it is booked. A yes to "Are you still there?", or one typed before the read-back was shown, gets the details read again.

## What the word checks cannot do

`rules.py` and `speech_check.py` match words. They do not understand a sentence, so they can never be complete. `tests/test_kinds.py` has the sentences, one list for each kind.

New sentences were written after the patterns and run once, before any fix. In the last such round, 12 of 16 emergencies and 10 of 14 false claims were caught, and none of the 20 ordinary sentences was stopped by mistake. The person who wrote the patterns also wrote these sentences, so real callers will probably miss more. The misses were fixed afterwards, and that does not raise the rate for the next new sentence.

So the model must catch the rest: `report_emergency` for emergencies, and its instructions for claims. With the real model this was tried on a few dozen sentences only, see `docs/QA_REPORT.md`. A false claim cannot create a booking, because only the API saves one.

## How a spoken call works

Hearing, thinking and speaking are separate, so every sentence is checked as text before it is said:

1. `ears.py` sends the microphone to `gemini-transcribe-live-1`, which writes what was said. It gets the names of the doctors and of the clinic, to spell them right.
2. `voice.py` gives that text to the same `Conversation` as the typed chat. The booking rules are the same code.
3. `mouth.py` has `gemini-4-live` read the checked sentence aloud. It is a conversation model, so what it said is written down again and compared with the text. When a number or several words differ, the sound stops and it is said again. After two tries the text is only shown.

The caller can speak over it, except over the advice in an emergency. A yes counts only when it began after the details were heard to the end, which the page reports.
