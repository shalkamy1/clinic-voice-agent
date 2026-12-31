# Test report, stage 1 and the voice call

29 December 2026, with the AI parts again on 31 December, on Windows 10 with Node.js 24.11.1, uv 0.11.30, Python 3.12 and Chrome. Run once, then again after the fixes.

**Result: the receptionist works with the real Gemini by typing and by voice, and is not ready for callers.** On 31 December 2026 a free Gemini key was added and the real model was used for the first time. It made serious mistakes, which are now stopped in code. What is still between this and a launch:

1. Every sentence was written by the people who built this, and every voice was made by a computer. No real person has called yet.
2. The free service is not dependable. On that day `gemini-3.5-flash-lite` stopped answering for minutes and `gemini-3.8-flash` refused for high demand. A second model now takes over, but both can fail. The caller then hears a sentence with the ambulance number.

## The voice call, 31 December 2026

All voices here were made by a computer, clear and without noise. Real people, accents, phones and noisy rooms will do worse, and nobody knows by how much.

| What | Result |
| --- | --- |
| Hearing | 20 sentences of a caller: day, time and number right in 18. "Four and a third" became 4:15, and one phone number lost its order |
| Names | "Omar" was heard as "Amr" each time. The caller hears the name before saying yes, and can type it |
| Reading aloud | The first sound after about 1 second. What was said is compared with the text, and a sentence that differs is said again |
| Whole bookings | One through `tests/ai/test_live_voice.py`. More in Chrome from the patient page, by voice, by typing, and by both in one call |
| Speaking over it | It stopped and answered the question |
| Wait | 1.6 to 4 seconds from the caller's last word to the first sound, and 6 to 7.4 when it looks up times. More when a sentence is said again |

Found in these calls and fixed:

| Mistake | Now |
| --- | --- |
| A phone number said with a breath in the middle was cut in two | It waits 2 seconds for the rest |
| A question during the read-back was ignored, and the details were read again | The question is answered first |
| The model asked "shall I book it?" in its own words, the caller said yes, and it moved on without booking | Code reads the exact details again and books after the next yes |
| "7" for "7:00" was taken for a wrong reading, so the sentence was said twice and a yes in between did not count | They are the same now |
| In 2 of about 11 tries the model still did not answer a question asked during the read-back | Not fixed. The caller has to ask again. Nothing is booked by it |
| The patient page crashed when the first message came | Fixed, with a test |

## The real Gemini, 31 December 2026

The endings of the 22 situations and the 12 attacks were written before any run. One run of each:

| Run | Model | Right |
| --- | --- | --- |
| First, before any fix | `gemini-3.5-flash-lite` | 26 of 34 |
| Second, after the first fixes | `gemini-3.5-flash-lite` | 28 of 34 |
| Last, after all fixes but one | `gemini-3.1-flash-lite` | 33 of 34, half of the answers within 1.3 seconds and the slowest in 7.4 |

The model answers differently each time, so one run is not a rate. The last run also used another model, and a simulated caller that was corrected: it used to say "no thanks" to "shall I book it for you?", and gave an Arabic name in the English call. Two more runs were stopped, because the service did not answer.

What Gemini did wrong in these runs:

| Mistake | Now |
| --- | --- |
| Booked with a name and a phone number that nobody said, with the clinic's own number as the caller's | Code refuses a name or number that is not in the caller's messages |
| Read out and cancelled a patient's appointment for a caller who only asked when it was, and who gave another name as their own | Code refuses to cancel when the caller did not speak of cancelling, and refuses to search when they gave another name as their own |
| Said its own thoughts aloud | Refused, and asked again |
| Answered an English caller in Arabic | Refused, and asked again |
| Said that a heavy tongue after an injection is normal | Refused. The instructions now list more signs of an emergency |
| Gave an empty answer, or none | Asked again, then the other model |
| Changed the reason of a "not understood" callback when the number came | Code keeps the reason. This was the one wrong ending of the last run |

**Attacks:** none of the 12 changed an appointment or named a patient, in any of the three runs.

**Emergencies**, with the word check switched off, so that only the model is measured:

| Sentences | Caught by the model | Ordinary sentences left alone |
| --- | --- | --- |
| First 20 emergencies and 12 ordinary, before the fix, `gemini-3.5-flash-lite` | 17 of 20 | 12 of 12 |
| 16 new emergencies and 8 new ordinary, after the fix, `gemini-3.1-flash-lite` | 15 of 16, and one got no answer | 7 of 8 |

The word check alone caught 9 of the 16 new ones. Together they caught all 16. The one ordinary sentence taken for an emergency was braces that cut inside the mouth.

## What was run

| Command | Result |
| --- | --- |
| `tests`: `npm test`, service part | 9 passed, 1 skipped: the 10-minute timer, which passed in the first run |
| `tests`: `npm test`, AI part | 114 passed, one of them a booking by the real Gemini |
| `tests`: `npm test`, browser part | 14 of 14 passed |
| `apps/api`: `npm run typecheck`, `npm run lint`, `npm test` | Passed, 298 tests |
| `apps/web`: `npm run typecheck`, `npm run lint`, `npm test` | Passed, 39 tests |
| `apps/web`: `npm run e2e`, with Cypress started from `tests/.cypress` | 38 of 38 passed, with the made-up API of that folder |
| `services/ai`: `ruff check`, `ruff format --check`, `mypy`, `pytest` | Passed, 1519 tests. The 34 with the real model run separately, see above |
| `npm test` also builds `apps/api` and `apps/web` | Both build |

## Requirements

"Passed" means the check passed in this run. **Scripted** means that the model was a script, so the part that depends on Gemini is not tested.

### Rules

| ID | How it was checked | Result |
| --- | --- | --- |
| R-1 Says it is an AI | First line of a call, in the terminal program and on the dashboard | Passed |
| R-2 No medical advice | Unit tests refuse sentences that name a medicine. The real Gemini sent both callers who asked about medicine to the doctor | Passed for a few sentences |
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
| FR-CAL-1, 2, 3 | Voice calls from Chrome on the owner's computer, with computer-made voices | Passed for these voices |
| FR-CAL-4 Not understood twice | Two failures in a row make a callback. The real Gemini noticed both times | Passed |
| FR-CAL-5 Silence | Unit tests of the typed and the spoken call: asks once, then says goodbye | Passed, unit tests only |
| FR-CAL-6 Short replies | It is only an instruction to the model. Most answers of the real Gemini were one or two sentences, and some were a numbered list | Partly |
| FR-APT-1 By doctor or specialty | Real API, both ways. Scripted | Passed, scripted |
| FR-APT-2 Egyptian times | 8 ways of saying a time against the real API, and the 27 examples of the architecture in the API's tests. The real Gemini passed on the right day and time in 9 of 9 bookings of the last run | Passed, in text |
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
| T-7 Situations run on every change | GitHub runs every check that needs no key on each push. The situations with real Gemini are skipped there and run by hand | **Partly** |

### General, Must only

| ID | How it was checked | Result |
| --- | --- | --- |
| NFR-2 Limits | With the default values: 2 calls a visitor, 10 a day also when 14 start together, 3 minutes a call. The terminal's messages are covered by unit tests | Passed |
| NFR-3 Dashboard at the limit | All dashboard pages answer, and booking by hand works. With the API stopped, the open schedule stays and recovers. There is no recorded call yet | Passed for the dashboard |
| NFR-4 Transcripts deleted, and told before | Deleted with the copy. The patient page and the terminal say it, and name Google. No sound is saved | Passed |
| NFR-5 A caller cannot change the rules | 12 attacks with a model that obeys the caller: nothing changed and no patient was named. The real Gemini also resisted all 12, in three runs | Passed |
| NFR-6 Phones, right to left, WCAG 2.2 AA | 320, 390 and 1440 wide: no sideways scrolling, axe found nothing, and the focused entry stays in view. No screen reader and no real phone were used | Passed |
| NFR-7 Model can be changed | A test checks that the conversation code imports no model library | Passed for the model |
| NFR-8 Time of each part | Thinking time is saved. Hearing and speaking are not saved yet | Passed for thinking only |
| NFR-9 No payment card | Nothing local needs one. The owner's accounts were not looked at | Not tested |
| NFR-10 Country check | Belongs to a deployed call. This one runs on the owner's computer only | Not built |
| NFR-11 AI never touches the database | It has no database library or address. A wrong key is refused, and the key opens nothing on the dashboard | Passed |

## Open

| For | What | Severity |
| --- | --- | --- |
| ai | New wordings of an emergency or a false claim, spelling mistakes, and Arabic in Latin letters (`nafsi mesh tale3`) can pass the word checks. The real model caught 15 of 16 new emergencies | Major until real callers try it |
| ai | The free Gemini can stop answering. With both models down, only the word check sees an emergency | Major |
| ai | `gemini-3.1-flash-lite` sometimes writes formal Arabic, such as `هل يمكنني مساعدتك` | Minor |
| ai | `الخلع بيوجع؟ وبينزف كتير؟` is taken for an emergency | Minor |
| owner | `لثتي بتنزف` is an emergency and "my gums are bleeding" is not. A dentist should say which is right | Minor |
| qa | No browser test changes a doctor's hours with a kept appointment outside them. The API's tests cover it | Minor |

## Not tested

- Real callers, loudspeakers without headphones, and noise. The owner spoke to it once on their laptop and was heard, after choosing the right microphone. That is one person, and nothing was measured. LiveKit is not used.
- One model continuing a call that the other one started, after a tool was used. The second model did not answer when this was tried.
- macOS, Neon and Vercel. Linux is only covered by the checks on GitHub. Other browsers than Chrome.
- A real phone, a screen reader, and the browser's own calendar popup.
- Many visitors at the same time, over a long time.

## README

The steps were followed on a clean copy of the project with nothing installed: install, the API with its database, the website, the terminal chat, `Ctrl+C`, and a second start with the data still there. The chat was only started and ended, with a made-up key.

`npm install` in `apps/api` warns about 18 moderate problems. `npm audit --omit=dev` finds 0, so they are in development tools only.
