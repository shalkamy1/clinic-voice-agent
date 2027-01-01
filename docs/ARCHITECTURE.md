# Architecture, stage 1

Stage 1 is **booking in text plus the dashboard**. `docs/openapi.yaml` holds the exact shape of every request and response. This file holds the behaviour behind them. If the two disagree, stop and report it. Do not pick one. The reasons are in `docs/DECISIONS.md`.

Voice was added after stage 1, for the owner's computer only: section 1.1. Not built: LiveKit rooms, n8n, the recorded call, phone numbers, deployment, and the country check (NFR-10), which belongs to a deployed call. Stage 1 has a results page, and it says that nothing has been measured yet.

## 1. The parts

```
Browser --> apps/web (3100) --/api/*--> apps/api (3101) --> PostgreSQL
Browser, patient page --WebSocket--> services/ai (3102) ---service key---> apps/api (3101)
Terminal chat: services/ai ---service key---> apps/api (3101)
```

| Folder | Owner | Contents |
| --- | --- | --- |
| `apps/api` | backend | NestJS. Rules, dates, sessions, limits, database. SQL migrations in `apps/api/migrations` |
| `apps/web` | frontend | Next.js dashboard and settings |
| `services/ai` | AI | Python typed chat. Package `clinic_ai` |
| `tests` | QA | Checks across services |
| `docs` | architect | This contract |

There is no workspace and no shared code package. Every folder has its own dependencies and lockfile (`npm` for TypeScript, `uv` for Python), so teams can install at the same time. The web may generate types from `docs/openapi.yaml`.

### 1.1 The patient page and its WebSocket

`/patient` opens `ws://<host of the page>:3102/voice` or `/chat`. The server listens on `localhost` only and refuses every `Origin` but `WEB_URL`. It reads the cookies of the visitor and of the logged-in patient, and asks the API which clinic copy and account they belong to, so a page cannot name another one. One call at a time, because the free Gemini allows five live sessions and a call uses up to three. No sound is saved.

| Page to server | Meaning |
| --- | --- |
| binary | Microphone, 16 kHz, 16-bit, one channel. Only `/voice` |
| `{"type":"typed","text"}` | A typed message. Also in a spoken call. Cut at 500 characters |
| `{"type":"played","id"}` | Sentence `id` was heard to its end |
| `{"type":"hangup"}` | The caller ends the call. Closing the page does the same |

| Server to page | Meaning |
| --- | --- |
| `ready` with `callId`, `seconds` | The call began, and how long it may last |
| `say` with `text`, and `id` in a spoken call | A sentence, followed by its sound: binary, 24 kHz, 16-bit |
| `said` with `id` | All of its sound was sent |
| `stop` | Throw away the sound that was not played yet. With `again: true` the same sentence is being said again |
| `unspoken` with `id` | It could not be read aloud as written. The text stays on the page |
| `heard` with `text` | What the caller was understood to say |
| `ended` with `callId`, `saved`, `result` | The call is over |
| `refused` with `code`, `resetsAt` | `busy`, `no_session`, `api_down`, `no_hearing`, or the API's code for a limit |

### Commands other teams rely on

| Folder | Command | Does |
| --- | --- | --- |
| `apps/api` | `npm run dev:db` | Runs embedded PostgreSQL 18 on port 54329, data in `apps/api/.pgdata`, until stopped |
| `apps/api` | `npm run db:migrate` | Applies new SQL migrations to `DATABASE_URL` |
| `apps/api` | `npm run dev` / `npm run build` then `npm start` | API on `PORT`, default 3101 |
| `apps/web` | `npm run dev` / `npm run build` then `npm start` | Website on port 3100 |
| both apps | `npm run typecheck`, `npm run lint`, `npm test` | Checks |
| `services/ai` | `uv run python -m clinic_ai.chat --clinic-id <uuid>` | Typed chat |
| `services/ai` | `uv run python -m clinic_ai.voice_server` | Calls from the patient page, on port 3102 |
| `services/ai` | `uv run pytest` | Tests. Needs no key |

Pin `embedded-postgres` to an 18.x version such as `18.7.0-beta.19`, because `latest` is 19. Start it with `initdbFlags: ['--encoding=UTF8', '--locale=C']`. Without this, Windows creates a database that cannot hold Arabic. Also start it with `postgresFlags: ['-c', 'io_method=sync']`, in `dev:db` and in tests. Without this, PostgreSQL 18 on Windows sometimes leaves an `io_worker` process running after `stop()`, and the test run then hangs or cannot delete its data folder.

### Environment variables

Each folder has its own `.env.example` with empty secrets.

| Service | Name | Default | Notes |
| --- | --- | --- | --- |
| api | `PORT` | 3101 | |
| api | `DATABASE_URL` | none, required | Local: `postgres://postgres:postgres@localhost:54329/clinic` |
| api | `SESSION_SECRET` | none, required | At least 32 characters, or the API refuses to start |
| api, ai | `AI_SERVICE_KEY` | none, required | Same rule. Same value in both |
| api | `CALL_MAX_SECONDS` | 180 | NFR-2 |
| api | `CALLS_PER_VISITOR_PER_DAY` | 2 | NFR-2 |
| api | `CALLS_PER_DAY` | 10 | NFR-2 |
| api | `MAX_LIVE_CLINICS` | 500 | Protects the free database |
| api | `TEST_NOW` | empty | An ISO instant. The clock starts there and runs on. The API refuses to start if it is set while `NODE_ENV=production` |
| web | `API_URL` | `http://localhost:3101` | Server side only |
| ai | `API_URL` | `http://localhost:3101` | |
| ai | `GOOGLE_API_KEY` | empty | When empty, the chat says so and exits, and tests that need it are skipped |
| ai | `WEB_URL` | `http://localhost:3100` | The only website that may start a call |
| ai | `VOICE_PORT` | 3102 | |
| ai | `VOICE_NAME` | Charon | A voice of Gemini |
| ai | `GEMINI_MODEL` | set by the AI team | Check the current text model name in Google's docs |

For typing by hand, raise the three call limits in your local `.env`. Do not change the defaults.

## 2. Conventions

- Base path `/v1`. JSON, UTF-8, camelCase. The database uses snake_case.
- IDs are UUIDs. Unknown body fields are refused with `validation_failed`.
- **Instants** are RFC 3339. The API always returns them with the Cairo offset, such as `2026-12-29T17:30:00+02:00`, and accepts any offset.
- **Dates** are `YYYY-MM-DD` and **clock times** are `HH:MM`, both in Africa/Cairo. Never use the browser's or the computer's own time zone. Egypt has summer time, so convert with a time zone library and never add a fixed number of hours.
- **Weekdays** are 0 to 6, where 0 is Sunday. The clinic week starts on Saturday.
- The API reads the time from one injectable clock and passes it into SQL. SQL never uses `now()` for a rule, so tests can fix the time.
- **Phones:** change Arabic digits to 0-9, drop spaces, dashes and brackets, change a leading `+20`, `0020` or `20` followed by 10 digits to `0`. The result must match `^01[0125][0-9]{8}$`, or the answer is `invalid_phone`. Store and return that form.
- **Names:** trimmed, 2 to 80 characters. The AI service always sends names in Arabic letters.
- Every error is `{ "error": { "code", "message", "details" } }`. `message` is English, for developers. The web and the AI service write their own Arabic for each `code`.
- Text from a caller (names, transcripts, summaries, notes) is untrusted. Show it as plain text only.
- The API removes the character U+0000 from every text, because PostgreSQL cannot store it. Length limits count Unicode characters, not bytes.
- The API accepts JSON bodies up to 4 MB, and a larger one gives `validation_failed`. The usual NestJS limit of 100 KB is too small for a long transcript.

## 3. Who may call what

### Visitor (the dashboard)

- `POST /v1/session` gives the visitor a clinic copy and sets the cookie `cvr_visitor`: `<visitorId>.<base64url HMAC-SHA256 of visitorId with SESSION_SECRET>`. It is `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`, plus `Secure` when `NODE_ENV=production`.
- **Two starts at the same moment are safe.** In one transaction: delete ended copies, then return the visitor's live copy with 200 if there is one, then check `MAX_LIVE_CLINICS`, then insert with `ON CONFLICT (visitor_id) DO NOTHING`. If no row was inserted, another request made the copy first: read it and return it with 200. Before the first cookie exists, two requests would be two visitors, so the web turns the button off while it waits.
- The cookie holds only a random visitor ID. The clinic copy and role are looked up in `clinics` on each request.
- The cookie lasts longer than the copy, so a visitor who starts a new copy keeps the same daily call limit.
- No valid cookie gives `no_session`. A valid cookie without a live copy gives `session_expired`. The web then offers to start a new copy.
- The browser only calls `/api/v1/...` on the website's own address. Next.js rewrites `/api/:path*` to `${API_URL}/:path*`, so the cookie belongs to the website. The API sends no CORS headers.
- Call `POST /v1/session` only after a button press, never on page load, so that bots do not create copies.

| | Receptionist | Manager |
| --- | --- | --- |
| Schedule, free times, appointments, calls, callbacks, totals, reading settings | yes | yes |
| Any write under `/v1/settings` | `manager_only` | yes |

A visitor starts as manager. `PUT /v1/session/role` switches between the two, in both directions, because a demo visitor owns the whole copy. The API checks the role stored in the database, not one sent by the browser.

### Patient (the page for calling)

- Everyone is a guest until they log in. `POST /v1/account` and `POST /v1/account/login` set the cookie `cvr_patient`, signed like the visitor's but with `patient:` before the ID, so neither can stand in for the other. An account works only in its own clinic copy, together with the visitor's cookie.
- **The number is not proven,** so an account shows only the calls whose `account_id` is its own. Never look anything up by its number for the patient.
- Passwords are salted and hashed with scrypt. A login counts as wrong before the password is read, so many at once cannot get past the limit of five in 15 minutes.
- A guest's call is saved for the clinic, with an empty `account_id`. Logging in later does not claim it.

### AI service

- Every `/v1/ai/*` request carries `Authorization: Bearer <AI_SERVICE_KEY>`, compared in constant time. The cookie is ignored there, and the key is ignored on dashboard endpoints.
- **Which clinic copy:** only `PUT /v1/ai/calls/{callId}` takes a `clinicId`, and the `accountId` of a logged-in patient. The API saves it on the call. Every later request names the `callId`, and the API reads the clinic from it. No later request can name a clinic.

A record that belongs to another clinic copy gives the same `not_found` as one that does not exist.

## 4. Database

PostgreSQL 18. This is the first migration. Use plain SQL files, because the overlap rule cannot be written in most ORM schemas.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE clinics (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id  uuid NOT NULL UNIQUE,
  role        text NOT NULL DEFAULT 'manager' CHECK (role IN ('receptionist','manager')),
  revision    bigint NOT NULL DEFAULT 1,
  name_ar     text NOT NULL,
  name_en     text NOT NULL,
  address_ar  text NOT NULL,
  address_en  text NOT NULL,
  phone       text NOT NULL,
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX clinics_expires_at ON clinics (expires_at);

CREATE TABLE doctors (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id           uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  position            int  NOT NULL,
  name_ar             text NOT NULL,
  name_en             text NOT NULL,
  specialty           text NOT NULL,
  appointment_minutes int  NOT NULL CHECK (appointment_minutes BETWEEN 10 AND 120 AND appointment_minutes % 5 = 0),
  active              boolean NOT NULL DEFAULT true,
  UNIQUE (clinic_id, id)
);

CREATE TABLE working_hours (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  doctor_id  uuid NOT NULL,
  weekday    int  NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time   time NOT NULL,
  CHECK (end_time > start_time),
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES doctors (clinic_id, id) ON DELETE CASCADE
);

CREATE TABLE holidays (
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  date      date NOT NULL,
  name_ar   text NOT NULL,
  name_en   text NOT NULL,
  PRIMARY KEY (clinic_id, date)
);

CREATE TABLE prices (
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  position  int  NOT NULL,
  name_ar   text NOT NULL,
  name_en   text NOT NULL,
  price_egp int  NOT NULL CHECK (price_egp >= 0),
  PRIMARY KEY (clinic_id, position)
);

CREATE TABLE insurers (
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  position  int  NOT NULL,
  name_ar   text NOT NULL,
  name_en   text NOT NULL,
  PRIMARY KEY (clinic_id, position)
);

CREATE TABLE calls (
  id                      uuid PRIMARY KEY, -- chosen by the AI service
  clinic_id               uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  started_at              timestamptz NOT NULL,
  deadline_at             timestamptz NOT NULL,
  ended_at                timestamptz,
  end_reason              text CHECK (end_reason IN ('completed','caller_left','silence','time_limit','error')),
  result                  text CHECK (result IN ('booked','rescheduled','cancelled','answered','handed_over','emergency','abandoned','failed')),
  summary                 text,
  transcript              jsonb NOT NULL DEFAULT '[]',
  failed_searches         int NOT NULL DEFAULT 0,
  matched_appointment_ids uuid[] NOT NULL DEFAULT '{}',
  UNIQUE (clinic_id, id),
  CHECK ((ended_at IS NULL) = (result IS NULL) AND (ended_at IS NULL) = (end_reason IS NULL))
);
CREATE INDEX calls_by_clinic ON calls (clinic_id, started_at DESC);

CREATE TABLE appointments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id     uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  doctor_id     uuid NOT NULL,
  patient_name  text NOT NULL,
  patient_phone text NOT NULL CHECK (patient_phone ~ '^01[0125][0-9]{8}$'),
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL,
  status        text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  source        text NOT NULL CHECK (source IN ('ai','dashboard','seed')),
  CHECK (ends_at > starts_at),
  UNIQUE (clinic_id, id),
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES doctors (clinic_id, id) ON DELETE CASCADE,
  -- FR-APT-6: one doctor in one clinic copy can never have two booked
  -- appointments that overlap. '[)' lets one start when another ends.
  CONSTRAINT appointments_no_overlap EXCLUDE USING gist (
    clinic_id WITH =,
    doctor_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'booked')
);
CREATE INDEX appointments_by_phone ON appointments (clinic_id, patient_phone);

CREATE TABLE proposals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id      uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  call_id        uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('book','reschedule','cancel')),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','superseded','failed')),
  caller_turn    int  NOT NULL,
  -- book, reschedule: the new time
  doctor_id      uuid,
  starts_at      timestamptz,
  -- book
  patient_name   text,
  patient_phone  text,
  -- reschedule, cancel: the appointment as it was when it was read back.
  -- book: appointment_id is set when it is confirmed.
  appointment_id uuid,
  from_doctor_id uuid,
  from_starts_at timestamptz,
  caller_said    text, -- the caller's words that confirmed it
  created_at     timestamptz NOT NULL,
  expires_at     timestamptz NOT NULL,
  confirmed_at   timestamptz,
  FOREIGN KEY (clinic_id, call_id) REFERENCES calls (clinic_id, id) ON DELETE CASCADE,
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES doctors (clinic_id, id) ON DELETE CASCADE,
  FOREIGN KEY (clinic_id, appointment_id) REFERENCES appointments (clinic_id, id) ON DELETE CASCADE,
  CHECK (kind = 'cancel' OR (doctor_id IS NOT NULL AND starts_at IS NOT NULL)),
  CHECK (kind <> 'book' OR (patient_name IS NOT NULL AND patient_phone IS NOT NULL)),
  CHECK (kind = 'book' OR (appointment_id IS NOT NULL AND from_doctor_id IS NOT NULL AND from_starts_at IS NOT NULL)),
  CHECK (status <> 'confirmed' OR (appointment_id IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE UNIQUE INDEX proposals_one_pending ON proposals (call_id) WHERE status = 'pending';

CREATE TABLE callbacks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  call_id    uuid NOT NULL UNIQUE,
  reason     text NOT NULL CHECK (reason IN ('caller_asked','angry','emergency','not_understood','unanswered_question','other')),
  name       text,
  phone      text,
  summary    text NOT NULL,
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','called','done')),
  created_at timestamptz NOT NULL,
  FOREIGN KEY (clinic_id, call_id) REFERENCES calls (clinic_id, id) ON DELETE CASCADE
);

-- Not tied to a clinic copy: it must outlive one. Holds a random ID and a number only.
CREATE TABLE call_usage (
  day        date NOT NULL,
  visitor_id uuid NOT NULL,
  calls      int  NOT NULL,
  PRIMARY KEY (day, visitor_id)
);
```

### Patients

The second migration, `002_patients.sql`, adds `patients` and links every appointment to one. `CRM_REQUIREMENTS.md`, section 4.1, has the matching rule.

- `insertAppointment` finds or makes the patient in the same transaction as the appointment. Writes in one clinic copy take turns, so parallel bookings for one new patient make one record.
- An appointment keeps the name and number it was booked with.
- A phone number is not unique, because a family can share one.
- Deleting a patient who has appointments is refused by the database.
- The AI service is not sent the patient or the duplicate mark.

The third, `003_patient_pages.sql`, adds what the patient pages need.

- `patients.search_name` is worked out by the database with the same spelling clean-up as `nameWords` in the API, and a test compares the two. Searches are a `POST`, so that names and numbers never get into an address or a log.
- A patient's calls are found through confirmed proposals, open callbacks, and accounts with the same number and full name. `callbacks.patient_id` is set when the name and number of the request fit one patient.
- Correcting a patient also corrects their upcoming appointments. The others keep what they were booked with.

The fourth, `004_attendance_and_tasks.sql`, adds who came and what the staff still have to do.

- `appointments.attendance` is empty until somebody marks it, and only a booked appointment can have a mark. The API refuses a mark before the start time.
- A missed mark makes one task, due today in Cairo. `UNIQUE (clinic_id, appointment_id)` on `tasks` keeps it at one, from any number of windows. Any other mark deletes the task, unless somebody closed it.
- A task made by hand has a text and no appointment. A closed task has an outcome, and can no longer be changed.
- `CallAppointment`, the appointment that the AI service gets, has no attendance.

### Transactions

Every transaction that writes to a clinic copy starts with:

```text
UPDATE clinics SET revision = revision + 1 WHERE id = $clinic AND expires_at > $now RETURNING id
```

No row means the copy has ended. This line does three jobs: it refuses writes to an ended copy, makes writes within one copy take turns, and raises the number the dashboard watches. Read everything you check a rule against **after** it, in the same transaction.

The overlap constraint stays the final guarantee even if code skips that line. Turn SQLSTATE `23P01` into `slot_unavailable` with reason `taken`. That error ends the transaction, so compute alternatives and mark a proposal `failed` in a new one.

## 5. Booking rules

One module in the API holds these rules. The dashboard and the AI service both go through it.

**Start times.** For each working range of a doctor on a date, start times are the range start plus 0, 1, 2... times `appointmentMinutes`, as long as the appointment ends by the range end. Work in Cairo wall time, then convert.

**A start time is free** when it is later than now, at most 60 days after today, not on a holiday, and overlaps no booked appointment of that doctor.

**When it is not free**, the reason is the first that fits:

| Order | Reason | Meaning |
| --- | --- | --- |
| 1 | `past` | Not later than now |
| 2 | `too_far` | More than 60 days after today |
| 3 | `holiday` | The clinic is closed that date |
| 4 | `doctor_off` | No working hours on that weekday |
| 5 | `outside_hours` | The appointment does not fit inside one working range |
| 6 | `not_a_start_time` | Inside hours, but not one of the start times |
| 7 | `taken` | Overlaps a booked appointment |

When several doctors were searched, return the reason lowest in the table, which is the one closest to being free.

**Alternatives** are the two free start times closest to the wanted one, from now to 14 days after the wanted date, among the doctors searched. On equal distance the earlier wins, then the doctor with the lower `position`. The two must have different start times. Return them in time order. The list can hold one or none.

**A whole day in the dashboard** (`GET /v1/availability`): when no time is free, `reason` is the one section 6.3 gives for a window that covers that whole day.

**Other rules**

- An inactive doctor is `not_found` for booking and is not sent to the AI service.
- A doctor with booked appointments in the future cannot be made inactive: `doctor_has_appointments`.
- Changing hours, holidays or appointment length keeps existing appointments as they are.
- Moving an appointment keeps its `id` and recalculates `endsAt`. Its own old time does not block it.
- An appointment that has started cannot be moved or cancelled: `appointment_in_past`. Its name and phone can be corrected.
- A cancelled appointment cannot be edited: `appointment_cancelled`. Cancelling it again returns it with 200.

## 6. Spoken times

The AI service sends what was said as structured words. It never sends a date or time it worked out. The API resolves the words against its own clock in Africa/Cairo (R-7).

```json
{
  "said": "بكرة بعد المغرب",
  "day": { "kind": "tomorrow" },
  "time": { "kind": "prayer", "prayer": "maghrib", "relation": "after" }
}
```

`said` is the caller's own words, for the logs. The API does not read meaning from it. `day` and `time` are both required. Use `{ "kind": "any" }` for a part the caller did not give.

### 6.1 Day

"Next occurrence" of a weekday means the first one **after** today.

| `kind` | Example | Result |
| --- | --- | --- |
| `today`, `tomorrow`, `day_after_tomorrow` | النهارده، بكرة، بعد بكرة | Today plus 0, 1, 2. See "After midnight" |
| `in_days`, `count` 1 to 60 | بعد تلات أيام | Today plus `count`. See "After midnight" |
| `in_weeks`, `count` 1 to 8 | بعد أسبوعين | Today plus 7 × `count`. See "After midnight" |
| `weekday`, `which: unspecified` or `this` | الخميس، الخميس ده | Next occurrence. If today is that weekday, see below |
| `weekday`, `which: next` | الخميس الجاي | Next occurrence. **Ambiguous** if it falls in the current week, Saturday to Friday |
| `weekday`, `which: after_next` | الخميس اللي بعد الجاي | Next occurrence plus 7. **Ambiguous** between plus 7 and plus 14 if the next occurrence falls in the current week, because then `next` has two meanings too |
| `month_day`, `day`, optional `month` | يوم 5، 5 يناير | The first such date from today on. Skip months without that day. "5/3" is 5 March |
| `exact_date`, `date` | | Only a date the API returned in an `ambiguous` answer |
| `any` | أقرب ميعاد | Today to 14 days after, soonest first |

**Weekday said on that same weekday.** Drop today if the asked time has passed: every reading of a clock time is not later than now, or the window has ended. Then the day is 7 days later. If today is still possible, `this` means today, and `unspecified` is **ambiguous** between today and 7 days later.

**After midnight.** From 00:00 to 03:59, many callers have not slept yet and still count from the day before. So `tomorrow`, `day_after_tomorrow`, `in_days` and `in_weeks` are **ambiguous** between the date in the table and the date one day earlier. `today` is not, because the day before is over.

"Next week" with no day is not a `kind`. The AI service asks which day.

### 6.2 Time

| `kind` | Fields | Result |
| --- | --- | --- |
| `clock` | `hour` 0 to 23, `minute` 0 to 59 **or** `minutePhrase`, `part`, `relation` | One time for `relation: at`, a window for `after` or `before` |
| `prayer` | `prayer`, `relation` | A window |
| `period` | `period` | A window |
| `any` | | The whole day |

**Minute phrases**, added to the hour in code. Leave `minutePhrase` out when `minute` is sent. If both are missing, the minute is 0.

| Phrase | Said | Minutes | Phrase | Said | Minutes |
| --- | --- | --- | --- | --- | --- |
| `five` | وخمسة | +5 | `half_plus_five` | ونص وخمسة | +35 |
| `ten` | وعشرة | +10 | `less_third` | إلا تلت | -20 |
| `quarter` | وربع | +15 | `less_quarter` | إلا ربع | -15 |
| `third` | وتلت | +20 | `less_ten` | إلا عشرة | -10 |
| `half_less_five` | ونص إلا خمسة | +25 | `less_five` | إلا خمسة | -5 |
| `half` | ونص | +30 | | | |

First turn the hour into a 24-hour one using `part`, then add the minutes, wrapping around midnight on the same date. An hour of 0 or 13 to 23 is used as it is and `part` is ignored. 12 with `evening` or `night` is the exception described below the table. For all other hours 1 to 12, `h12` is the hour with 12 as 0:

| `part` | Said | Hour |
| --- | --- | --- |
| `am`, `dawn` | AM، الفجر | `h12` |
| `pm`, `afternoon`, `evening` | PM، العصر، المغرب أو مساءً | `h12 + 12` |
| `morning` | الصبح | 12 stays 12, others unchanged |
| `noon` | الضهر | 11 stays 11, others `h12 + 12` |
| `night` | بالليل | 5 to 11 become `+ 12`, others `h12` |
| `unspecified` | الساعة خمسة | Two readings: `h12` and `h12 + 12` |

**12 in the evening or at night is midnight, never noon.** "الساعة 12 مساءً" and "12 بالليل" mean the end of the day the caller named, so the hour is 24. Minutes are added to that: 12 and a half is 00:30 on the **next** date, and 12 less a quarter is 23:45 on the named date. When the result is on the next date, that date is the one checked against section 5. The AI service sends `evening` for مساءً. It sends `pm` only when the caller said "PM" in English or when it sends back an option from the API, so `pm` with 12 is always noon.

**Two readings.** Keep those that are later than now and fit the working hours of a searched doctor that date, ignoring existing appointments. For a single time, "fit" means the appointment is inside one working range. For a window, at least one start time is in it. **Nothing fits a closed date**, which is one that is `too_far`, `holiday` or `doctor_off`. The caller then hears that the day is closed and is not asked about the time.

- One left: use it.
- Two left: **ambiguous**, about the time.
- None left: use the `h12 + 12` reading and answer `unavailable` with the reason from section 5.

**Windows.** The start is included and the end is not.

| Words | Window |
| --- | --- |
| `clock` `after` T | T to T + 3 hours, at most 24:00 |
| `clock` `before` T | T - 3 hours, at least 00:00, to T. Before midnight at the end of a day is 21:00 to 24:00 of that day |
| `period` `morning`, `noon`, `afternoon`, `evening`, `night` | 06-12, 12-15, 15-17, 17-20, 20-24 |
| `prayer` `at` P | P - 30 minutes to P + 30 minutes |
| `prayer` `before` P | P - 2 hours to P |
| `prayer` `after` P | P to the next prayer. After `fajr` ends at 12:00, after `isha` at 24:00 |

"After sunset" is `maghrib` `after`. "بعد الضهر" is `dhuhr` `after`. "خمسة العصر" is a `clock` with `part: afternoon`. Prayer times come from the `adhan` package: Egyptian method, latitude 30.0444, longitude 31.2357, default madhab, for that date. The package reads the date from the computer's own time zone fields, so pass `new Date(year, month - 1, day)` built from the Cairo date. As a check, `maghrib` is 17:04 on 2026-12-29 and 20:00 on 2026-06-29. They move through the year, so no table is kept.

### 6.3 The answer

`POST /v1/ai/calls/{callId}/availability` takes `when` and exactly one of `doctorId` or `specialty`. A specialty searches its active doctors by `position`. The answer has one `status`:

| `status` | When | What the AI service does |
| --- | --- | --- |
| `available` | One exact time was asked and it is free | Offers `slots[0]` |
| `options` | A window, a whole day or `any`, with free times | Offers the one or two `slots` |
| `unavailable` | Nothing free fits | Gives the `reason`, offers `slots`, the alternatives |
| `ambiguous` | The words fit two days or two times | Asks which of the two `options`, then sends the chosen `when` back unchanged |

- Check the day first. If it is ambiguous, answer at once without looking at the time.
- `about` is `day` or `time`. Each option holds a complete `when`. For a day it has `day: { kind: exact_date, date }`. For a time it has the same clock with `part: am` or `part: pm`.
- For a window, `slots` are the two free times closest to its start, or to its end when the relation is `before`, in time order. Two slots must have different start times.
- For an unavailable window the wanted time, used for alternatives, is that same start or end. The reason is `past` if the window has ended. Otherwise use the reasons in section 5 that apply to a date, then `outside_hours` if no start time is in the window, then `past` if the only start times in it have gone, then `taken`.
- For day `any`, look at all 15 dates together.
  1. With two readings of a clock time, settle the reading once for all the dates. If each reading fits on at least one date, not always the same one, the answer is `ambiguous` about the time, and each option keeps `day: { kind: any }`. If only one fits anywhere, use it on every date. If neither does, use `h12 + 12`.
  2. Collect the first two free matches in time order and answer `options`.
  3. If there are none, answer `unavailable` with the first two free times from now to 14 days after today, at any time of day. Work out the reason for each date and each searched doctor as above, and return the one lowest in the section 5 table. So `taken` is said only when a matching time exists and is booked. A doctor with no working hours gives `doctor_off`, with no `slots`.

### 6.4 Examples to test against

Seed clinic, created on Monday 28 December 2026 at 12:00 Cairo time. All four seed days apply (section 11), and the demo holiday is Saturday 9 January 2027. `mona` is Dr. Mona. `new` is a doctor just added, with no hours and 30 minutes. A clock without a part is `unspecified`.

<!-- examples:start -->
| # | Now | Doctor | Day | Time | Answer |
| --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-28 12:00 | mona | tomorrow | maghrib after | options 2026-12-29 17:30, 2026-12-29 18:00 |
| 2 | 2026-12-28 12:00 | mona | tomorrow | clock 5 | unavailable taken 2026-12-29 17:30, 2026-12-29 18:00 |
| 3 | 2026-12-28 12:00 | mona | tomorrow | clock 5 half | available 2026-12-29 17:30 |
| 4 | 2026-12-28 12:00 | mona | tomorrow | clock 9 | ambiguous time am, pm |
| 5 | 2026-12-28 12:00 | mona | tomorrow | clock 6 less_quarter | unavailable not_a_start_time 2026-12-29 17:30, 2026-12-29 18:00 |
| 6 | 2026-12-28 12:00 | mona | weekday 4 next | clock 6 | ambiguous day 2026-12-31, 2027-01-07 |
| 7 | 2027-01-01 12:00 | mona | weekday 4 next | clock 6 | available 2027-01-07 18:00 |
| 8 | 2026-12-28 12:00 | mona | weekday 4 unspecified | clock 6 | available 2026-12-31 18:00 |
| 9 | 2026-12-28 12:00 | mona | weekday 1 unspecified | clock 6 | ambiguous day 2026-12-28, 2027-01-04 |
| 10 | 2026-12-28 12:00 | mona | weekday 1 this | clock 6 | available 2026-12-28 18:00 |
| 11 | 2026-12-28 12:00 | mona | weekday 5 unspecified | any | unavailable doctor_off 2026-12-31 21:00, 2026-12-31 21:30 |
| 12 | 2026-12-29 00:30 | mona | tomorrow | clock 6 | ambiguous day 2026-12-29, 2026-12-30 |
| 13 | 2026-12-28 12:00 | mona | any | any | options 2026-12-28 12:30, 2026-12-28 13:00 |
| 14 | 2026-12-28 12:00 | mona | today | clock 10 morning | unavailable past 2026-12-28 12:30, 2026-12-28 13:00 |
| 15 | 2026-12-29 00:30 | mona | day_after_tomorrow | clock 6 | ambiguous day 2026-12-30, 2026-12-31 |
| 16 | 2026-12-29 00:30 | mona | in_days 3 | clock 6 | ambiguous day 2026-12-31, 2027-01-01 |
| 17 | 2026-12-29 00:30 | mona | in_weeks 2 | clock 6 | ambiguous day 2027-01-11, 2027-01-12 |
| 18 | 2026-12-28 12:00 | mona | weekday 4 after_next | clock 6 | ambiguous day 2027-01-07, 2027-01-14 |
| 19 | 2027-01-01 12:00 | mona | weekday 4 after_next | clock 6 | available 2027-01-14 18:00 |
| 20 | 2026-12-28 12:00 | mona | month_day 9 | clock 9 | unavailable holiday 2027-01-10 09:00, 2027-01-10 09:30 |
| 21 | 2026-12-28 12:00 | mona | any | clock 9 | ambiguous time am, pm |
| 22 | 2026-12-28 12:00 | mona | any | clock 6 | options 2026-12-28 18:00, 2026-12-29 18:00 |
| 23 | 2026-12-28 12:00 | mona | any | clock 3 dawn | unavailable outside_hours 2026-12-28 12:30, 2026-12-28 13:00 |
| 24 | 2026-12-28 12:00 | mona | any | clock 6 less_quarter | unavailable not_a_start_time 2026-12-28 12:30, 2026-12-28 13:00 |
| 25 | 2026-12-28 12:00 | new | any | any | unavailable doctor_off |
| 26 | 2026-12-28 12:00 | mona | tomorrow | clock 12 evening | unavailable outside_hours 2026-12-29 21:00, 2026-12-29 21:30 |
| 27 | 2026-12-28 12:00 | mona | tomorrow | clock 12 pm | available 2026-12-29 12:00 |
<!-- examples:end -->

### 6.5 Labels

The API builds these texts. No one else formats a time for a caller.

- `labelAr`: `الثلاثاء 29 ديسمبر الساعة 5:30 مساءً`. Use `صباحًا` before 12:00, `ظهرًا` from 12:00 to 12:59, then `مساءً`. A day label stops before `الساعة`, and a time label is only `5:30 مساءً`.
- `labelEn`: `Tuesday 29 December at 5:30 PM`.
- Weekdays from Sunday: الأحد، الاثنين، الثلاثاء، الأربعاء، الخميس، الجمعة، السبت. Months: يناير، فبراير، مارس، أبريل، مايو، يونيو، يوليو، أغسطس، سبتمبر، أكتوبر، نوفمبر، ديسمبر.

## 7. Propose, then confirm (R-5, R-6)

The AI service has no way to write an appointment in one step.

1. **Propose.** `POST /v1/ai/calls/{callId}/proposals` with `kind`, the details, and `callerTurn`. Nothing is booked and the time is not held. The API checks every rule, saves the proposal for 5 minutes, and returns `readBackAr` and `readBackEn`.
2. **Read back.** The AI service says the read-back text as it is and waits for the caller.
3. **Confirm.** Only after a clear yes, `POST .../proposals/{proposalId}/confirm` with the new `callerTurn` and `callerSaid`.
4. **Say "booked"** only after a 200 whose `appointment.status` is `booked` (or `cancelled` for a cancellation).

`callerTurn` is the number of the caller's latest message, starting at 1. Confirm needs a higher number than the proposal had, or the answer is `confirm_needs_new_turn`. The AI service fills `callerTurn` and `callerSaid` **in code** from the real conversation, never from the model's own output. This stops the model from proposing and confirming in one breath. The API cannot judge whether the words mean yes. That check belongs to the AI service.

A new proposal in the same call replaces the pending one (`superseded`), which covers a change of mind. The old one is replaced even when the new one is refused, for example with `slot_unavailable`, so an old time can never be confirmed by mistake. Replace it in its own transaction first, then check and save the new one.

**Confirm, in order, inside one transaction:**

1. Already `confirmed`: return 200 with the appointment as it is now, and write nothing. This comes first, so a retry works even after the call has ended.
2. The call has ended: `call_ended`. It has an emergency: `emergency_call`.
3. `superseded`: `proposal_closed`. `failed`: `slot_unavailable` again, with new alternatives and reason `taken` if the time is now free. The AI service must propose again.
4. Past `expiresAt`: `proposal_expired`. Turn too low: `confirm_needs_new_turn`.
5. Move and cancel: the appointment must still have the same doctor and time and be booked, or the answer is `appointment_changed`. If it has started since, the answer is `appointment_in_past`.
6. Book and move: check the time again with section 5. If it is not free, mark the proposal `failed` and answer `slot_unavailable`.
7. Write the appointment and mark the proposal `confirmed` together. Return 200.

**Retries.** After a timeout or a 5xx, the AI service may repeat any `/v1/ai` request with the same body, up to twice. Repeating a proposal only replaces it, so use the ID from the latest answer.

**Read-back texts**

| Kind | Arabic | English |
| --- | --- | --- |
| `book` | `هحجز لحضرتك عند {doctorAr} {labelAr}، باسم {name}، ورقم الموبايل {digits}. أأكد الحجز؟` | `I will book you with {doctorEn} on {labelEn}, for {name}, mobile number {digits}. Shall I confirm?` |
| `reschedule` | `هنقل ميعاد حضرتك من {oldLabelAr} إلى {labelAr} عند {doctorAr}. أأكد التغيير؟` | `I will move your appointment from {oldLabelEn} to {labelEn} with {doctorEn}. Shall I confirm?` |
| `cancel` | `هلغي ميعاد حضرتك عند {doctorAr} {labelAr}. أأكد الإلغاء؟` | `I will cancel your appointment with {doctorEn} on {labelEn}. Shall I confirm?` |

`{digits}` is the phone with a space between digits, for FR-APT-5.

**Confirmation messages (FR-MSG-1).** An ended call has `confirmations`, one for each appointment that was booked, moved or cancelled in the call. A parent who books two children gets two. Each is built from the **last** confirmed proposal for that appointment and from the appointment as it is when read, in the order those proposals were confirmed. The list is empty if there were none. The terminal prints them all. Nothing is sent.

| Kind | Arabic | English |
| --- | --- | --- |
| `book` | `تم تأكيد حجزك في {clinicAr} عند {doctorAr} {labelAr}.` | `Your appointment at {clinicEn} with {doctorEn} is booked for {labelEn}.` |
| `reschedule` | `تم نقل ميعادك في {clinicAr} عند {doctorAr} إلى {labelAr}.` | `Your appointment at {clinicEn} with {doctorEn} was moved to {labelEn}.` |
| `cancel` | `تم إلغاء ميعادك في {clinicAr} عند {doctorAr} {labelAr}.` | `Your appointment at {clinicEn} with {doctorEn} on {labelEn} was cancelled.` |

If staff cancelled the appointment after a `book` or `reschedule`, that appointment has no confirmation.

## 8. Calls

A typed chat is a call.

**Start.** The AI service makes a UUID and sends `PUT /v1/ai/calls/{callId}` with the `clinicId`. Repeating it returns the same call and does not use up the limit twice. The answer holds the clinic's details, which are the only source for answers about hours, address, doctors, prices and insurance (R-4).

**Finding an appointment.** `POST .../appointments/search` with a phone and name returns booked appointments in the future that match **both**. No match is an empty list, which must not say which of the two was wrong (FR-APT-8).

- Compare names after removing Arabic diacritics and tatweel, turning أ إ آ into ا, ة into ه, ى into ي, making Latin letters lower case, and joining repeated spaces. The first word must be equal, and every word given must appear in the saved name in the same order. So "أحمد" matches "أحمد سمير", and "سمير" does not.
- After 3 empty searches in one call, every further search gives `too_many_searches`. The AI service then hands over.
- A proposal to move or cancel only accepts an `appointmentId` found by a search in this call, or booked in this call. Any other is `not_found`. The API keeps these in `matched_appointment_ids`.

**Handing over.** `PUT .../callback` creates the call's one callback request, or updates it. A field left out keeps its saved value. Send it as soon as the reason is known, and before ending the call.

- **A bad detail never blocks a callback.** The API does not refuse one because of its `name`, `phone` or `summary`. A name or phone that is null or breaks the rules in section 2 is treated as left out. The API keeps the first 1000 characters of `summary`, and an empty one is allowed. This holds for every reason. Only a broken request gives `validation_failed`: a missing or unknown `reason`, a missing `summary`, an unknown field, or a wrong JSON type.
- When the caller gives a number, the AI service also writes it in `summary` as the caller said it, so a landline or an incomplete number still reaches the staff.
- **The reason only goes up to `emergency`, never down.** Once it is `emergency`, a later request with another reason keeps `emergency` and updates the other fields.
- **When the reason becomes `emergency` for the first time, `status` goes back to `new`**, even if staff had marked the callback `called` or `done`. It therefore always enters `openEmergencies`. A repeated `emergency` request does not touch `status`, so it cannot reopen one that staff have handled. No other update touches `status`.

```sql
INSERT INTO callbacks AS c (clinic_id, call_id, reason, name, phone, summary, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7) -- $4 and $5 are null when missing or unusable
ON CONFLICT (call_id) DO UPDATE SET
  status  = CASE WHEN excluded.reason = 'emergency' AND c.reason <> 'emergency' THEN 'new' ELSE c.status END,
  reason  = CASE WHEN c.reason = 'emergency' THEN c.reason ELSE excluded.reason END,
  name    = coalesce(excluded.name, c.name),
  phone   = coalesce(excluded.phone, c.phone),
  summary = excluded.summary
RETURNING *;
```

**Emergency (R-3).** The AI service checks for emergencies in code before the model answers. It then says the fixed message and sends the callback with reason `emergency`. From then on the API refuses proposals and confirmations in that call with `emergency_call`, and any pending proposal becomes `superseded`. Message: `دي ممكن تكون حالة طارئة. اتصل بالإسعاف على 123 أو روح لأقرب مستشفى دلوقتي. وأنا بلّغت الاستقبال.` Leave out the last sentence if the callback was not saved, and send it again after each caller message and before `end` until it is.

**End.** `POST .../end` with `endReason`, `summary` and the transcript. The first one is kept, and a repeat returns it. The API works out `result` itself, so the AI service cannot claim a booking that is not there. The first that fits:

1. A callback with reason `emergency`: `emergency`.
2. Any other callback: `handed_over`.
3. The last confirmed proposal: `booked`, `rescheduled` or `cancelled`.
4. `endReason` is `error`: `failed`. It is `completed`: `answered`. Otherwise: `abandoned`.

**State** is worked out when read: `ended` if it has an end, `lost` if it has none 60 seconds after its deadline, otherwise `in_progress`.

**Timings (NFR-8).** Each transcript line has `hearingMs`, `thinkingMs` and `speakingMs`. In typed chat, hearing and speaking are `null`. Put `thinkingMs` on the assistant's lines.

## 9. Usage limits

- Starting a call checks, in order: `CALLS_PER_VISITOR_PER_DAY`, giving `visitor_limit_reached`, then `CALLS_PER_DAY` for all visitors, giving `daily_limit_reached`. Both are 429 with `details.resetsAt`, the next midnight in Cairo.
- The day is the Cairo date. After the usual clinic update, take `pg_advisory_xact_lock(1)`, then read the sum and add one in the same transaction, so that parallel starts cannot pass the limit.
- A call may last `CALL_MAX_SECONDS`. The answer to the start holds `deadlineAt`. The AI service says goodbye by then and ends with `time_limit`.
- From 15 seconds after the deadline, the API answers `call_ended` to everything on that call except `callback`, `end`, and a repeated confirm. After `end` it also refuses a new `callback`.
- Creating a clinic copy when `MAX_LIVE_CLINICS` are alive gives `demo_full`.
- The dashboard keeps working when a call limit is reached (NFR-3).

## 10. Deletion and refresh

**Deletion.** `expiresAt` is 24 hours after creation and never moves. Every read and write checks it, so access ends at that moment. The rows are then deleted with `DELETE FROM clinics WHERE expires_at <= $now`, and every other table follows by cascade, transcripts included. It runs at the start of each `POST /v1/session` and every 10 minutes inside the API process. The same job deletes `call_usage` rows from days before today. An ended or deleted copy gives `session_expired` to the visitor, `clinic_not_found` when starting a call, and `call_not_found` for a running one.

**Refresh.** While the page is visible, the dashboard asks for `GET /v1/updates` every 3 seconds. When `revision` changes, it reloads the data on screen. It stops while the page is hidden and asks at once when it is shown again. After a failed request it keeps showing the old data, says that it is out of date, and tries again after 3 seconds.

`openEmergencies` lists callbacks with reason `emergency` and status `new`. The web shows them first in another colour, with text and not colour alone, and plays a sound for an ID it has not seen **in `openEmergencies`** before. Seeing the ID in the callback list does not count, because an ordinary callback can become an emergency later. Browsers block sound until the visitor has clicked, so offer a "turn on sound" button and say when sound is off.

## 11. The seed clinic

Every new copy gets this data in the same transaction as the `clinics` row. All of it is made up.

- **Clinic:** عيادة سنان التجريبية / Senan Demo Dental Clinic. Address: 12 شارع النموذج، القاهرة / 12 Example Street, Cairo. Phone: 01000000000.
- **Specialties** are a fixed list in the API, sent in the settings:

| Code | Arabic | English |
| --- | --- | --- |
| `general` | أسنان عام | General dentistry |
| `orthodontics` | تقويم الأسنان | Orthodontics |
| `pediatric` | أسنان الأطفال | Children's dentistry |
| `endodontics` | علاج الجذور | Root canal treatment |
| `surgery` | جراحة الفم | Oral surgery |

- **Doctors**, `position` 1 to 3:

| Arabic | English | Specialty | Minutes | Hours |
| --- | --- | --- | --- | --- |
| د. منى السيد | Dr. Mona El-Sayed | `general` | 30 | Saturday to Thursday, 09:00-14:00 and 17:00-22:00 |
| د. كريم عادل | Dr. Karim Adel | `orthodontics` | 30 | Saturday, Monday, Wednesday, 16:00-21:00 |
| د. سارة نبيل | Dr. Sara Nabil | `pediatric` | 20 | Sunday, Tuesday, Thursday, 12:00-18:00 |

- **Prices in pounds:** كشف / Check-up 300. تنظيف وتلميع / Cleaning and polishing 600. حشو عادي / Filling 800. علاج عصب / Root canal 2000. خلع عادي / Simple extraction 500. استشارة تقويم / Orthodontic consultation 400.
- **Insurers:** تأمين النموذج / Example Insurance. الرعاية التجريبية / Demo Care.
- **Holiday:** today + 12 days, or + 13 if that is a Friday. إجازة تجريبية / Demo holiday.
- **Appointments**, source `seed`: for each date from today to today + 3, for each doctor by `position`, take that date's start times in order and book numbers 1, 4 and 10, counting from 0, where they exist. On today's date this includes times that have passed. Give each the next patient from the list, starting again after the last.
- **Past appointments:** the same for the four days before today. The first six patients are only in the past: كمال فتحي (phone ends in 15), a mother and two children on one number, هالة فؤاد and آدم كريم and ليان كريم (13), and one possible duplicate, نهى رمزي and نهى رمزي السيد (16). Then the list below from its start. The first appointment was missed and has an open task due on its own day, the last has no mark, and the others were attended.
- **Patients:** number *n* from 1 to 12 has the phone `010000000` followed by *n* in two digits: أحمد سمير، فاطمة حسن، محمود علي، نورا إبراهيم، يوسف خالد، هدى مصطفى، عمر فاروق، سلمى طارق، حسن عبد الله، ليلى أشرف، مروان سعيد، دينا وائل.
- **No calls and no callbacks.** The lists start empty and their totals start at 0, so no made-up number looks like a result. The attendance totals count the sample appointments, and the page says so.

`openingHours` in the clinic's details is not stored. For each weekday it is the working ranges of all active doctors, joined where they touch or overlap.

## 12. What the AI service must do in code

These are not left to the model's instructions:

1. The first line says that it is an AI (R-1).
2. Emergency check before the model sees a message (R-3).
3. A request for a person leads to a callback without argument (R-8).
4. Times come only from API answers. Give the model numbered choices and keep the real `doctorId` and `startsAt` in code.
5. Confirm only when a caller message after the read-back is a clear yes (section 7).
6. Success is said with a fixed text after the 200, not written by the model (R-6).
7. After two turns in a row that were not understood, hand over with `not_understood` (FR-CAL-4).
8. Texts are cut to their limits before sending, keeping the start: `said` 200 characters, `callerSaid` 500, a transcript line 2000, both summaries 1000. Empty transcript lines are left out, and only the last 300 lines are sent. One long message must never make the API refuse `end` and lose the call record.
9. The conversation logic does not import a model library. The model sits behind one small interface, so that tests run a scripted one and stage 3 can change it (NFR-7).

A test with a scripted model proves the code around the model. It does not prove that Gemini understands Egyptian Arabic, and no report may say that it does.
