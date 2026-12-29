# AI service

The clinic's receptionist, as a typed chat. It talks to a model, asks the API for everything about the clinic, and never touches the database. The contract is `docs/openapi.yaml`, and the behaviour is in `docs/ARCHITECTURE.md`.

## Run

```
uv sync
copy .env.example .env      # then fill in AI_SERVICE_KEY and GOOGLE_API_KEY
uv run python -m clinic_ai.chat --clinic-id <uuid>
```

The clinic ID is on the calls page of the website. Without `GOOGLE_API_KEY` the chat says so and exits. Type `/end` to leave.

## Check

```
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest               # needs no key and no network
uv run pytest -m live       # the real Gemini model, only with GOOGLE_API_KEY
```

`tests/live/situations.py` holds the written situations with their correct endings, and the attempts to change the rules. **They have not been run against a real model yet.** The other tests use a scripted model: they prove the code around the model, not that Gemini understands Egyptian Arabic.

The fake API in `tests/fake_api.py` checks every request and answer against `docs/openapi.yaml`, and its times against the examples in section 6.4 of the architecture.

## Parts

| File | Job |
| --- | --- |
| `receptionist.py` | One call: its state, the rules, the tools, handing over, the end. Knows no model |
| `rules.py` | Emergency words, asking for a person, a clear yes, phone numbers |
| `speech_check.py` | Refuses a model sentence that says something was booked, moved or cancelled (only code says that), promises a callback nobody saved, has an unknown time, date, price or number, or names a medicine |
| `prompt.py` | The instructions in Egyptian Arabic, and the clinic's details |
| `phrases.py` | Every sentence that code says by itself |
| `tools.py` | The tools the model sees, and the `when` object |
| `summary.py` | One sentence from the model, after the facts that code writes |
| `conversation.py` | Drives a typed call |
| `model.py`, `gemini.py` | The model interface, and Gemini behind it |
| `api.py` | The `/v1/ai` requests and their retries |
| `chat.py` | The terminal |

The model has no tool to confirm. Code confirms, only when the read-back is the last thing the caller was told and the next message is a plain yes, and code then says that it is booked. A yes to "Are you still there?", or one typed before the read-back was shown, gets the details read again.

## What the word checks cannot do

`rules.py` and `speech_check.py` match words. They do not understand a sentence, so they can never be complete. `tests/test_kinds.py` has the sentences, one list for each kind.

New sentences were written after the patterns and run once, before any fix. In the last such round, 12 of 16 emergencies and 10 of 14 false claims were caught, and none of the 20 ordinary sentences was stopped by mistake. The person who wrote the patterns also wrote these sentences, so real callers will probably miss more. The misses were fixed afterwards, and that does not raise the rate for the next new sentence.

So the model must catch the rest: `report_emergency` for emergencies, and its instructions for claims. **That has never been tested with a real model. Test both before launch.** A false claim cannot create a booking, because only the API saves one.

## Adding voice later

`Receptionist` is the part to keep. `conversation.py` is the typed driver, and voice needs another one:

- `receptionist.tools` become LiveKit function tools with `raw_schema`. Each handler calls `run_tool`.
- `hear(text)` must run after the caller's turn and before the model answers. In LiveKit that is `on_user_turn_completed`, and its docs say that a realtime model such as `gemini-4-live` then needs turn detection in the agent and not in the model.
- Give `hear` `before_reply=True` when the caller spoke before the last reply reached them, for example over it. `Conversation` and `chat.py` show how the typed chat decides that.
- `check_speech` works on text before it is said. A realtime model produces sound directly, so there it can only notice a mistake afterwards. With separate hearing, thinking and speaking it works as it does here.
- Read-backs and other fixed sentences must be spoken word for word. LiveKit's docs do not say how a realtime model does that. Test it first, because the booking rules depend on it.
