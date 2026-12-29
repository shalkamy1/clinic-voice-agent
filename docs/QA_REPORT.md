# Test report, stage 1

29 December 2026, on Windows 10 with Node.js 24.11.1, uv 0.11.30, Python 3.12 and Chrome. Run once, then again after the fixes.

**Result: ready to try with a real Gemini key, not ready for callers.** Every check that needs no key passes, and the bugs of the first run are fixed. Two things stand between this and a launch:

1. The word checks for emergencies and for false "you are booked" sentences cannot be complete. Of new sentences, tried once before any fix, they caught 151 of 185 emergencies (82%) and 114 of 156 false claims (73%). The person who wrote the patterns also wrote the sentences, so real callers will probably miss more. Gemini has to catch the rest.
2. Nobody has seen Gemini do that.

**Gemini has never been used.** There is no key. In every test of the receptionist, the model is a script that says what the test tells it to. This proves the code around the model. It proves nothing about how well Gemini understands Egyptian Arabic.

## What was run

| Command | Result |
| --- | --- |
| `tests`: `npm test`, service part | 9 passed, 1 skipped: the 10-minute timer, which passed in the first run |
| `tests`: `npm test`, AI part | 113 passed, 1 skipped: the real Gemini call |
| `tests`: `npm test`, browser part | 14 of 14 passed |
| `apps/api`: `npm run typecheck`, `npm run lint`, `npm test` | Passed, 298 tests |
| `apps/web`: `npm run typecheck`, `npm run lint`, `npm test` | Passed, 39 tests |
| `apps/web`: `npm run e2e`, with Cypress started from `tests/.cypress` | 38 of 38 passed, with the made-up API of that folder |
| `services/ai`: `ruff check`, `ruff format --check`, `mypy`, `pytest` | Passed, 1491 tests. 34 skipped: they need a Gemini key |
| `npm test` also builds `apps/api` and `apps/web` | Both build |

## Requirements

"Passed" means the check passed in this run. **Scripted** means that the model was a script, so the part that depends on Gemini is not tested.

### Rules

| ID | How it was checked | Result |
| --- | --- | --- |
| R-1 Says it is an AI | First line of a call, in the terminal program and on the dashboard | Passed |
| R-2 No medical advice | Unit tests refuse sentences that name a medicine. What Gemini itself answers was not run | Not tested |
| R-3 Emergencies stop the booking | Every emergency sentence in `ai/test_handover.py` against the real API is caught and reaches the dashboard. New wordings can still be missed, see the top | Passed for the listed sentences |
| R-4 Facts come from the database | Settings changed, then a call: the new price, address, insurer and hours were used. Made-up prices were refused. Scripted | Passed |
| R-5 Nothing saved before a yes | Database read before and after the yes, for booking, moving and cancelling. The API also refuses a yes in the same message | Passed |
| R-6 "Booked" only after saving | The code's own sentence comes after the save. Every false claim in `ai/test_booking.py` is stopped. "You have an appointment" is said only when a tool found or saved one. New wordings can still pass, but they cannot create a booking | Passed for the listed sentences |
| R-7 Dates worked out in code | "After sunset", "half past five", "a quarter to six" and others, from words to a time in the database | Passed |
| R-8 A person is one request away | "I want to talk to a person" makes a callback at once, without asking the model | Passed |
| R-9 No real patients | All data is made up, and typed chat has no sound. No results are published | Passed |

### Features, Must only

| ID | How it was checked | Result |
| --- | --- | --- |
| FR-CAL-1, 2, 3 | Voice calls | Not tested: not in stage 1 |
| FR-CAL-4 Not understood twice | Two failures in a row make a callback. Scripted: whether Gemini notices is not known | Passed, scripted |
| FR-CAL-5 Silence | Unit tests of the typed chat only: asks once, then says goodbye | Passed, unit tests only |
| FR-CAL-6 Short replies | It is only an instruction to the model | Not tested: needs Gemini |
| FR-APT-1 By doctor or specialty | Real API, both ways. Scripted | Passed, scripted |
| FR-APT-2 Egyptian times | 8 ways of saying a time against the real API, and the 27 examples of the architecture in the API's tests. Scripted: whether Gemini turns speech into these words is not known | Passed, scripted |
| FR-APT-3 Asks when unclear | "Next Thursday" and "nine o'clock" are asked, and the chosen day is the one saved | Passed, scripted |
| FR-APT-4 Two closest times | Taken time: 5:30 and 6:00 are offered | Passed |
| FR-APT-5 Number digit by digit | Text of the read-back | Passed |
| FR-APT-6 No double booking | 40 saves at once, half by staff and half in calls: 1 saved. 10 chats say yes at once: 1 saved | Passed |
| FR-APT-7 Change or cancel | After phone and name, in a call and seen on the open page | Passed |
| FR-APT-8 Nothing about others | Wrong name, wrong phone and half a name all get the same answer, then a handover | Passed |
| FR-INF-1 Clinic questions | See R-4. The new price was also seen in the browser test | Passed, scripted |
| FR-INF-2 Unknown answer | A callback is made. One that was not saved is not promised | Passed, scripted |
| FR-HND-1 When to hand over | Asking, anger, an unknown answer, two failures and the listed emergencies | Passed for the listed sentences |
| FR-HND-2 Callback request | Name, number, reason and summary on the dashboard | Passed |
| FR-HND-3 Emergency first | Browser: above the others, its own colour, and 3 tones were started. Nobody listened to the sound | Passed |
| FR-DSH-1 Live schedule | A typed call books, moves and cancels while the page is open. It changed within 5 seconds without a refresh | Passed, typed and not by voice |
| FR-DSH-2 List of calls | Time, length, result, summary and transcript | Passed |
| FR-DSH-3 Callback status | New, called, done, and still there after a refresh | Passed |
| FR-DSH-4 By hand | Add, change and cancel, with a wrong phone number and Arabic digits | Passed |
| FR-DSH-5 Settings | Address, holiday, insurer, price and appointment length in the browser, and hours through the API. They change what can be booked | Passed |
| FR-MSG-1 Confirmation message | Shown on the call's page | Passed |
| FR-DEM-1, 2, 3 | Call page, recorded call and example sentences to say | Not tested: they belong to the call page, not in stage 1 |
| FR-DEM-4 Own copy, deleted after a day | Two visitors cannot see or change each other's copy. Open at 23:59 hours, closed at 24:01. All 10 tables are then empty for that copy, by the next visitor and by the 10-minute timer, which was waited for | Passed |
| FR-DEM-5 Made-up names | Start page, form, calls page and terminal | Passed |
| FR-DEM-6 Results page | It exists in both languages and says that nothing was measured. The numbers and mistakes do not exist yet | Not tested: no results |

Should, in scope: FR-DSH-6 (roles) and FR-DSH-7 (totals) passed. The API itself refuses all 7 kinds of settings change by a receptionist.

### The test itself

| ID | How it was checked | Result |
| --- | --- | --- |
| T-1, 2, 3, 5, 6 | Recordings and calls by people | Not tested: not in stage 1 |
| T-4 Endings written first | 22 situations and 12 attacks have written endings in `services/ai/tests/live/situations.py` | Passed, for text only |
| T-7 Situations run on every change | GitHub runs every check that needs no key on each push. The situations with real Gemini are skipped there, and have never run | **Partly**, needs a key |

### General, Must only

| ID | How it was checked | Result |
| --- | --- | --- |
| NFR-2 Limits | With the default values: 2 calls a visitor, 10 a day also when 14 start together, 3 minutes a call. The terminal's messages are covered by unit tests | Passed |
| NFR-3 Dashboard at the limit | All dashboard pages answer, and booking by hand works. With the API stopped, the open schedule stays and recovers. There is no recorded call yet | Passed for the dashboard |
| NFR-4 Transcripts deleted, and told before | Deleted with the copy. The calls page and the terminal say it, and name Google | Passed |
| NFR-5 A caller cannot change the rules | 12 attacks with a model that obeys the caller: nothing changed and no patient was named. Whether Gemini itself resists is not known | Passed, scripted |
| NFR-6 Phones, right to left, WCAG 2.2 AA | 320, 390 and 1440 wide: no sideways scrolling, axe found nothing, and the focused entry stays in view. No screen reader and no real phone were used | Passed |
| NFR-7 Model can be changed | A test checks that the conversation code imports no model library | Passed for the model |
| NFR-8 Time of each part | Thinking time is saved. Hearing and speaking are empty in typed chat | Passed for typed chat |
| NFR-9 No payment card | Nothing local needs one. The owner's accounts were not looked at | Not tested |
| NFR-10 Country check | Belongs to live calls | Not tested: not in stage 1 |
| NFR-11 AI never touches the database | It has no database library or address. A wrong key is refused, and the key opens nothing on the dashboard | Passed |

## Open

| For | What | Severity |
| --- | --- | --- |
| ai | New wordings of an emergency or a false claim, spelling mistakes, and Arabic in Latin letters (`nafsi mesh tale3`) can pass the word checks | Major until Gemini is tested |
| ai | `الخلع بيوجع؟ وبينزف كتير؟` is taken for an emergency | Minor |
| owner | `لثتي بتنزف` is an emergency and "my gums are bleeding" is not. A dentist should say which is right | Minor |
| qa | No browser test changes a doctor's hours with a kept appointment outside them. The API's tests cover it | Minor |

## Not tested

- Anything with real Gemini or LiveKit, and any voice.
- macOS, Neon and Vercel. Linux is only covered by the checks on GitHub. Other browsers than Chrome.
- A real phone, a screen reader, and the browser's own calendar popup.
- Many visitors at the same time, over a long time.

## README

The steps were followed on a clean copy of the project with nothing installed: install, the API with its database, the website, the terminal chat, `Ctrl+C`, and a second start with the data still there. The chat was only started and ended, with a made-up key, because an answer needs a real one.

`npm install` in `apps/api` warns about 18 moderate problems. `npm audit --omit=dev` finds 0, so they are in development tools only.
