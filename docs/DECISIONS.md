# Decisions

Choices made for stage 1, with the reason. Details are in `ARCHITECTURE.md`.

## Made

| # | Decision | Why |
| --- | --- | --- |
| D-1 | A database exclusion constraint prevents overlapping bookings, not only code | It holds under parallel requests and with bugs in the code (FR-APT-6). Neon lists `btree_gist` for PostgreSQL 14 to 19, and the Windows build of `embedded-postgres` includes it |
| D-2 | SQL files for the schema, not an ORM schema | Most ORM schemas cannot express that constraint |
| D-3 | Writes within one clinic copy take turns, using the `clinics` row | One line removes most race conditions. One visitor owns a copy, so waiting does not matter |
| D-4 | The website passes `/api/*` on to the API | On separate free addresses the session cookie would be a third-party cookie, which browsers block |
| D-5 | The cookie is a signed random visitor ID. The role and copy are in the database | No sessions table is needed, and the daily limit survives a new clinic copy |
| D-6 | A visitor can switch between manager and receptionist | They own the whole copy. The role shows how the product works and protects nothing from the visitor |
| D-7 | The AI service names the clinic once, at the start of a call | A later request cannot reach another copy by mistake or because of what a caller said |
| D-8 | Proposal, then confirmation in a later caller message | R-5 is checked by the API and not only asked of the model |
| D-9 | A proposal does not hold the time | Holding needs expiry rules. If someone else takes it first, the caller hears so and gets two other times |
| D-10 | The API works out how a call ended | The model cannot report a booking that was not saved (R-6) |
| D-11 | Prayer times are calculated with `adhan` | "After sunset" moves by about three hours through the year, from about 17:00 in December to 20:00 in June, and R-7 wants this in code |
| D-12 | "Next Thursday" is ambiguous only when the nearest one is in the current Saturday to Friday week | In the other case people mean the nearest one, and asking every time is tiresome. "The Thursday after next" is ambiguous under the same condition. The read-back still catches a mistake |
| D-13 | The clinic's opening hours are worked out from the doctors' hours | Two places to set hours would disagree |
| D-14 | Only Egyptian mobile numbers | One clear rule, and demo numbers are made up. A real clinic would also need landlines |
| D-15 | The dashboard asks for changes every 3 seconds | The requirements choose this, and it needs no extra service |
| D-16 | A typed chat uses the same limits as a call | One rule. Local values can be raised with environment variables |
| D-17 | No shared code package or workspace | Three teams can install and build at the same time without sharing a lockfile |
| D-18 | The seed has no calls, callbacks or totals | Made-up ones could be read as real results |
| D-19 | Working hours end at 23:59 at the latest in version 1 | A normal time field cannot hold 24:00. A doctor who works until midnight is saved as ending at 23:59, so an appointment that would end exactly at 24:00 is not offered. Hours after midnight are entered on the next weekday, from 00:00 |
| D-20 | A callback is saved even when the name, phone or summary is not usable | An emergency alert must not be lost because of a wrong phone number (R-3). The number as said goes in the summary |
| D-21 | "12 in the evening" is midnight, and the API does not ask | That is what "12 مساءً" usually means. Noon is said with "الضهر" |
| D-22 | "The soonest at 9" asks morning or evening if both fit on any of the 15 dates | FR-APT-3. Otherwise the same words would be asked about before 9 in the morning and guessed after it |
| D-23 | Hearing, thinking and speaking are three separate steps | A model that hears and speaks by itself cannot be checked before it speaks. As text, every sentence passes the same checks as in the typed chat |
| D-24 | `gemini-4-live` reads the sentences, not the text-to-speech model | Its first sound came after about 1 second, against 3.5 to 17 for `gemini-3.8-flash-lite-tts`. It could say something else, so what it said is compared with the text |
| D-25 | The browser talks straight to the AI service on the owner's computer, without LiveKit | No new account and nothing to deploy. A public demo needs LiveKit or a server, and the country check |
| D-26 | A patient's account is a mobile number and a password, with no code sent to the phone | A code costs money. Without it anyone can write any number, so an account shows only the conversations held while logged in to it, never what the clinic has on that number. The clinic itself still sees every call |

## Open, for the owner

1. **Physical deletion once deployed.** Access always ends at 24 hours. Rows are deleted at the next new visitor or by the timer inside the API. On Vercel the timer cannot be relied on, so the deployment stage needs a scheduled job, and the page text should match how often it runs.
2. **Daily limit and cookies.** Someone who clears their cookies counts as a new visitor. The total of 10 calls a day still holds. Counting by IP address was not used, because many people in Egypt share one.
3. **Meaning of "next Thursday"** (D-12), of "12 مساءً" (D-21), and of "tomorrow", "in three days" and "in two weeks" after midnight. Check them with the clinics in step 0.
4. **Matching a caller** needs the phone and at least the first name. That fits a demo. A real clinic needs something stronger.
5. **Specialties** are a fixed list for dentistry. Another kind of clinic needs a code change.
6. **Waiting list** (FR-APT-9, Could) is not built.
7. **Country check** (NFR-10) comes with deployment. Until then calls run only on the owner's computer.
8. **Situations with real Gemini on every change** (T-7, Must). GitHub runs every check that needs no key on each push. The situations with the real model are skipped there, because the free Gemini key has a small daily limit and does not belong on GitHub yet. Run them by hand until the owner decides.
9. **Emergencies with real Gemini.** The word checks caught 82% of new emergency sentences on the first try, so the model must catch the rest. On 31 December 2026 the real model caught 15 of 16 new ones and the last one got no answer (`QA_REPORT.md`). Try it with real callers and a dentist before any clinic uses this.
10. **Bleeding gums.** `لثتي بتنزف` is an emergency today, and the same sentence in English is not. A dentist should decide.
