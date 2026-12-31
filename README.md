# Clinic Voice Receptionist

An AI receptionist for a made-up dental clinic in Egypt. It speaks Egyptian Arabic, books, moves and cancels appointments, answers questions about the clinic, and hands over to a person. The clinic's staff see everything on a dashboard.

**What works now:** the booking rules, the dashboard, and a patient page where you call the receptionist by voice or type to it. It runs on your own computer. The recorded call, the reminders and phone numbers are not built yet.

**What has not been tested:** real callers. The voice was only tried with computer-made voices, and the typing with the real Gemini: `docs/QA_REPORT.md` has the results, the mistakes it made and the open bugs.

| Folder | What it is |
| --- | --- |
| `apps/api` | Backend: NestJS and PostgreSQL. All booking rules live here |
| `apps/web` | Website: Next.js. The start page, the dashboard and the results page |
| `services/ai` | The receptionist: Python and Gemini. It asks the API, never the database |
| `tests` | Tests that need all of these together |
| `docs` | Requirements, architecture, decisions, design and the test report |

## What you need

Windows 10 or 11, with:

- Node.js 24.9 or newer (tried with 24.11.1)
- [uv](https://docs.astral.sh/uv/), which gets Python 3.12 by itself (tried with 0.11.30)
- Google Chrome, only for the browser tests

Docker and PostgreSQL are not needed. The database comes with `npm install`. Nothing here needs a payment card.

## Run it

Use PowerShell. The paths start from this folder.

### 1. Database and API: first terminal

```powershell
cd apps/api
npm install
npm run local
```

The first start makes `apps/api/.env` with random secrets and a database in `apps/api/.pgdata`. It is ready when it prints `Nest application successfully started`. The API is on http://localhost:3101 and the database on port 54329. `Ctrl+C` stops both, and the data stays.

### 2. Website: second terminal

```powershell
cd apps/web
npm install
npm run build
npm start
```

Open http://localhost:3100 and press `افتح نسخة من العيادة`. You get your own copy of the clinic for 24 hours.

To change the code of the website, use `npm run dev` in place of the last two commands.

### 3. The receptionist: third terminal

This step needs a free Gemini key from [Google AI Studio](https://aistudio.google.com/apikey). Never turn on billing for its project. Google may use what you say and type, and a person there may hear it, so use made-up names and numbers only.

```powershell
cd services/ai
uv sync
copy .env.example .env
```

Open `services/ai/.env` and fill in two values:

- `AI_SERVICE_KEY`: the same value as in `apps/api/.env`
- `GOOGLE_API_KEY`: your key

Then start it and leave the terminal open:

```powershell
uv run python -m clinic_ai.voice_server
```

It prints `Ready for calls from http://localhost:3100 on port 3102`. Open the website at exactly that address, go to the page `المريض`, and press `اتصل بالصوت` to speak or `اكتب رسالة` to type. The browser asks for the microphone the first time. Headphones help, so that the microphone does not hear the receptionist. If it does not hear you, choose another microphone from the list in the call: the page warns when no voice comes in. In a spoken call you can also type, for example a number that was misheard. The call shows on the calls page, and a booking shows on the schedule without a refresh.

One visitor gets 2 calls a day, and everyone together 10. To try more, raise `CALLS_PER_VISITOR_PER_DAY` and `CALLS_PER_DAY` in `apps/api/.env` and start the API again.

### If something goes wrong

| What you see | What to do |
| --- | --- |
| `AI_SERVICE_KEY must have at least 32 characters` | Make `services/ai/.env` and fill in the key, as in step 3 |
| `GOOGLE_API_KEY is empty, so the chat cannot run` | The same, for the Gemini key |
| The patient page says `خدمة المكالمات مش شغالة` | The program of step 3 is not running, or the website is open at another address than its `WEB_URL` |
| The website says `مش عارفين نوصل للسيرفر` | The API is not running. Do step 1 |
| Start again with an empty database | Stop the API, delete `apps/api/.pgdata`, and do step 1 |

## Test it

First do `npm install` in `apps/api` and `apps/web`, and `uv sync` in `services/ai`, as above. **Stop the API and the website**, because the tests use the same ports and build both again.

Everything together, with the real API, database and website:

```powershell
cd tests
npm install
npm test
```

It uses its own temporary database, never yours, and stops everything it started. The model is a script, so these tests say nothing about how well Gemini understands Arabic. `docs/QA_REPORT.md` says what is still open.

| Command in `tests` | What it runs |
| --- | --- |
| `npm test -- --only=service` | The API and the database: parallel bookings, roles, limits, deletion |
| `npm test -- --only=ai` | The receptionist's tools against the real API |
| `npm test -- --only=browser` | Cypress, in Chrome |
| `npm test -- --timer` | Everything, and 10 more minutes to see the API delete an old copy by itself |

Add `--skip-build` when nothing in `apps` has changed. With `GOOGLE_API_KEY` in `services/ai/.env`, the `ai` part also makes one typed and one spoken call with the real Gemini.

Each part alone:

| Folder | Commands |
| --- | --- |
| `apps/api` | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| `apps/web` | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| `services/ai` | `uv run ruff check .`, `uv run ruff format --check .`, `uv run mypy`, `uv run pytest` |

### On GitHub

`.github/workflows/checks.yml` runs all of these on every push, except a push that changes only documents that no test reads. A newer push to the same branch stops the older run. There is no Gemini key on GitHub, so the tests with the real model are shown as skipped.

### Cypress on this computer

Cypress does not start from its normal folder here, `AppData\Local\Cypress\Cache`, because of a permission on the folder `AppData\Local`. Cypress suggests an `icacls` command that changes that permission. It was not run: that is the owner's decision. Instead, the first browser test copies Cypress into `tests/.cypress`, about 660 MB, and runs it from there. For the same reason `npm run e2e` in `apps/web` needs this first:

```powershell
$env:CYPRESS_CACHE_FOLDER = "$PWD\..\..\tests\.cypress"
```
