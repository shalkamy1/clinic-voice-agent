# Clinic Voice Receptionist: Requirements

An AI receptionist that answers a clinic's calls in Egyptian Arabic. It understands what the caller wants, checks the real schedule, books, changes or cancels the appointment, and hands the call to a person when it should. The clinic sees everything on a dashboard.

- **Status:** draft 0.3, free services only, with a NestJS backend and a Python AI service
- **Purpose:** a portfolio project that anyone can open and try. The clinic, doctors and patients are all made up.
- **Priorities:**
  - **Must:** version 1 does not ship without it.
  - **Should:** expected, but can be delayed.
  - **Could:** nice to have if there is time.

---

## 1. Background

### 1.1 The problem

A small clinic has one receptionist. While they are busy with a patient or the clinic is closed, calls go unanswered. How many bookings are lost this way is not known, so ask 3 clinics before building (section 8, step 0).

### 1.2 What already exists

- Edesy sells voice agents and says they support Egyptian Arabic.
- HumAI offers WhatsApp booking for Egyptian clinics, in text and not by voice.
- Callab.ai (Clusterlab) builds voice AI for the region.

The idea is not new, and the project should not claim that it is. What it adds is a demo anyone can call without signing up, a published test in Egyptian Arabic with its mistakes, and open code.

---

## 2. Users

| User                  | What they need                                                 |
| --------------------- | -------------------------------------------------------------- |
| Caller (patient)      | To book or change an appointment by talking normally           |
| Receptionist          | To see bookings, and take the calls the AI could not finish    |
| Clinic manager        | To set doctors, hours, prices and rules, and see how calls end |
| Recruiter or engineer | To try it in a minute, even without speaking Arabic            |

---

## 3. Rules that apply everywhere

If a requirement below conflicts with one of these rules, the rule wins.

| ID  | Rule                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-1 | **It says it is an AI** in its first sentence.                                                                                                            |
| R-2 | **It gives no medical advice.** No diagnosis, no medicine, no opinion on symptoms.                                                                        |
| R-3 | **Possible emergencies stop the booking.** It says a fixed message to call an ambulance (123) or go to the nearest hospital, and alerts the receptionist. |
| R-4 | **Appointments, prices and hours come from the database.** The model never makes them up.                                                                 |
| R-5 | **Nothing is booked, changed or cancelled before the caller says yes** to the doctor, day and time read back to them.                                     |
| R-6 | **It says "booked" only after the database has saved it.**                                                                                                |
| R-7 | **Dates and times are worked out in code.** The model passes on what was said, such as "tomorrow after sunset", and code turns it into a time.            |
| R-8 | **A person is always one request away.** If the caller asks for a person, it does not argue.                                                              |
| R-9 | **No real patients in the demo.** The project does not save sound, and published numbers are measured numbers.                                            |

---

## 4. Version 1: features

### 4.1 The call (FR-CAL)

| ID       | Requirement                                                                                            | Priority |
| -------- | ------------------------------------------------------------------------------------------------------ | -------- |
| FR-CAL-1 | Start a call from the browser with one button, with no sign-up.                                        | Must     |
| FR-CAL-2 | Understand and speak Egyptian Arabic, including the English words people mix in.                       | Must     |
| FR-CAL-3 | The caller can interrupt, and the AI stops talking and listens.                                        | Must     |
| FR-CAL-4 | If it did not understand, ask once in another way. After two failures in a row, hand over to a person. | Must     |
| FR-CAL-5 | After a silence, ask if the caller is still there, then end the call politely.                         | Must     |
| FR-CAL-6 | Keep replies to one or two short sentences, with one question at a time.                               | Must     |
| FR-CAL-7 | While it checks the schedule, say a short phrase so the line is not silent.                            | Should   |
| FR-CAL-8 | Hold the call in English if the caller speaks English.                                                 | Should   |

### 4.2 Appointments (FR-APT)

| ID       | Requirement                                                                                                | Priority |
| -------- | ---------------------------------------------------------------------------------------------------------- | -------- |
| FR-APT-1 | Book by specialty or doctor name, with a day and a time.                                                   | Must     |
| FR-APT-2 | Understand Egyptian ways of giving a time: "tomorrow after sunset", "next Thursday", "half past five".     | Must     |
| FR-APT-3 | If a time could mean two things, ask. For example, whether "next Thursday" is this week or the week after. | Must     |
| FR-APT-4 | If the time is taken, offer the two closest free times.                                                    | Must     |
| FR-APT-5 | Take the name and phone number, and read the number back digit by digit.                                   | Must     |
| FR-APT-6 | Two callers cannot book the same time, even at the same moment.                                            | Must     |
| FR-APT-7 | Change or cancel an appointment after matching the phone number and name.                                  | Must     |
| FR-APT-8 | Never tell a caller about another patient's appointments.                                                  | Must     |
| FR-APT-9 | If nothing suits the caller, add them to a waiting list.                                                   | Could    |

### 4.3 Questions about the clinic (FR-INF)

| ID       | Requirement                                                                            | Priority |
| -------- | -------------------------------------------------------------------------------------- | -------- |
| FR-INF-1 | Answer about hours, address, doctors, prices and insurance from the clinic's settings. | Must     |
| FR-INF-2 | If the answer is not in the settings, say so and offer that the clinic calls back.     | Must     |

### 4.4 Handing over to a person (FR-HND)

| ID       | Requirement                                                                                           | Priority |
| -------- | ----------------------------------------------------------------------------------------------------- | -------- |
| FR-HND-1 | Hand over when the caller asks, is angry, has a possible emergency, or was not understood twice.      | Must     |
| FR-HND-2 | In version 1, handing over creates a callback request with the name, number, reason and call summary. | Must     |
| FR-HND-3 | Emergencies appear first on the dashboard, with a different colour and a sound.                       | Must     |
| FR-HND-4 | Move the live call to a person in the browser.                                                        | Could    |

### 4.5 Dashboard (FR-DSH)

| ID       | Requirement                                                                                     | Priority |
| -------- | ----------------------------------------------------------------------------------------------- | -------- |
| FR-DSH-1 | A schedule by day and doctor. An appointment booked by voice appears at once without a refresh. | Must     |
| FR-DSH-2 | A list of calls: time, length, result, summary and written transcript.                          | Must     |
| FR-DSH-3 | Callback requests with a status: new, called, done.                                             | Must     |
| FR-DSH-4 | Add, change or cancel an appointment by hand.                                                   | Must     |
| FR-DSH-5 | Settings for doctors, working hours, holidays, appointment length, prices and insurance.        | Must     |
| FR-DSH-6 | Two roles: receptionist, and manager who can also change settings.                              | Should   |
| FR-DSH-7 | Totals: calls, bookings, handovers, and the most common reasons for a handover.                 | Should   |

### 4.6 Confirmation and reminders (FR-MSG)

| ID       | Requirement                                                                                                                                               | Priority |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FR-MSG-1 | Show the confirmation message on the screen when the call ends. The demo sends no real message.                                                           | Must     |
| FR-MSG-2 | An n8n workflow that sends the confirmation and a reminder a day before, to a test email only. It runs on your own computer, and its file is in the repo. | Should   |

### 4.7 The demo (FR-DEM)

| ID       | Requirement                                                                                             | Priority |
| -------- | ------------------------------------------------------------------------------------------------------- | -------- |
| FR-DEM-1 | Show the call, the live transcript and the schedule side by side, so the booking is seen as it happens. | Must     |
| FR-DEM-2 | A recorded sample call with English subtitles, for visitors with no microphone or no Arabic.            | Must     |
| FR-DEM-3 | Three example sentences to say, with their English meaning.                                             | Must     |
| FR-DEM-4 | Each visitor gets their own copy of the clinic, deleted after a day.                                    | Must     |
| FR-DEM-5 | Ask visitors to use a made-up name and number.                                                          | Must     |
| FR-DEM-6 | A results page in Arabic and English with the numbers from section 5 and at least 5 real mistakes.      | Must     |

---

## 5. The test

### 5.1 Calls

| ID  | Requirement                                                                                                                                             | Priority |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| T-1 | First, 20 booking sentences recorded by at least 5 people, tried on the free services in section 7.3.                                                   | Must     |
| T-2 | Then 50 full calls by at least 10 people, following situations and not a fixed script.                                                                  | Must     |
| T-3 | The 50 calls cover booking, changing, cancelling, taken times, clinic questions, unclear times, a change of mind, noise and emergencies.                | Must     |
| T-4 | Each situation has its correct ending written down before the call.                                                                                     | Must     |
| T-5 | People who record agree in writing to how their voice is used, including that Google may use it and a person there may hear it. They use made-up names. | Must     |
| T-6 | After fixing mistakes, measure again with new calls, not the same ones.                                                                                 | Must     |
| T-7 | Text versions of the situations run automatically on every change to the code.                                                                          | Must     |

### 5.2 What is measured

| Measure             | Meaning                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Correct ending      | The call ended as it should, without a person helping                                                        |
| Correct appointment | Doctor, day, time, name and number are all right in the database                                             |
| Wrong booking       | Something was saved that the caller did not agree to                                                         |
| Emergencies caught  | How many emergency calls got the fixed message                                                               |
| Right handover      | It handed over when it should, and not when it could finish by itself                                        |
| Reply delay         | From the end of the caller's speech to the start of the reply                                                |
| Cost                | Always zero in version 1. Also work out what a minute would cost on the paid plan, from the published prices |

**Must be met before launch:** no wrong bookings and no missed emergencies in the 50 calls. The other targets are set after the first run, because any number chosen now would be a guess. Fifty calls give an early sign and not proof, and the results page must say so.

---

## 6. General requirements

| ID     | Requirement                                                                                                                                                                         | Priority |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-1  | The reply starts within 1.5 seconds in most turns.                                                                                                                                  | Should   |
| NFR-2  | Limits that keep the demo inside the free plans: 3 minutes a call, 2 calls a day per visitor and 10 calls a day in total, each with a clear message.                                | Must     |
| NFR-3  | When the limit is reached or a service is down, the recorded call and the dashboard still work.                                                                                     | Must     |
| NFR-4  | Transcripts are deleted with the visitor's copy of the clinic. Before the call starts, the page says this, and says that Google may use the sound and text to improve its products. | Must     |
| NFR-5  | What a caller says cannot change the rules or show other patients' data. Test with at least 10 attempts.                                                                            | Must     |
| NFR-6  | The site works on phones, right to left, and follows WCAG 2.2 AA.                                                                                                                   | Must     |
| NFR-7  | Speech and language services can each be changed without rewriting the call logic.                                                                                                  | Must     |
| NFR-8  | Every call keeps the time spent in each part: hearing, thinking and speaking.                                                                                                       | Must     |
| NFR-9  | No service has a payment card or billing turned on. When a free limit is reached, the service stops and nothing is charged.                                                         | Must     |
| NFR-10 | Visitors from the EU, Iceland, Liechtenstein, Norway, Switzerland and the UK get the recorded call, not the live one. The server checks this, not only the page.                    | Must     |
| NFR-11 | The AI service never touches the database. It asks NestJS, using a secret key, and NestJS checks every rule before saving.                                                          | Must     |

---

## 7. Free tools

Limits were read on 28 December 2026 from each service's own pages. They can change, so check them again before launch.

### 7.1 The main choice

| Part                           | Tool                                                                                | Free limit                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Hearing, thinking and speaking | Gemini Live API, starting with `gemini-4-live`                                      | Free tier, 65,000 tokens a minute. No daily limit is listed |
| The call                       | LiveKit Cloud, Build plan                                                           | 1,000 agent minutes a month, 5 calls at once, no card       |
| The agent's code               | The AI service: Python with LiveKit Agents, hosted on the same LiveKit plan         | 1 agent                                                     |
| Website                        | Next.js, TypeScript and Tailwind CSS on Vercel Hobby                                | 100 GB of transfer a month                                  |
| Backend                        | NestJS (TypeScript) on Vercel Hobby                                                 | 4 hours of active CPU a month, shared with the website      |
| Database                       | PostgreSQL on Neon                                                                  | 1 GB and 100 compute hours a month, no card                 |
| Live updates                   | LiveKit messages during a call, and a refresh every few seconds on the dashboard    | Part of the plans above                                     |
| Messages                       | n8n in Docker on your own computer                                                  | Free to run yourself                                        |
| Tests                          | Jest for NestJS, pytest for the AI service, Cypress for the website, GitHub Actions | Free for public repositories                                |

One Gemini Live model does the hearing, thinking and speaking, so there is only one service to connect. It can be interrupted, and it can call the booking tools.

**Who does what**

| Service    | Built with                 | Its job                                                                                           |
| ---------- | -------------------------- | ------------------------------------------------------------------------------------------------- |
| Website    | Next.js                    | The call page, the dashboard and the results page                                                 |
| Backend    | NestJS                     | Booking rules, working out dates and times, sign-in and roles, usage limits, and access to a call |
| AI service | Python with LiveKit Agents | Hears, understands and speaks, asks NestJS to book, and sends the call summary at the end         |

- The booking rules are written once, in NestJS. The dashboard and the AI service both use them.
- Keep sign-in sessions in a signed cookie or in PostgreSQL, not in the server's memory, which can be lost on Vercel.
- A demo visitor does not sign in. They get a temporary session as the manager of their own copy of the clinic.
- FastAPI is not needed in version 1, because nothing calls the AI service over HTTP. Add it only if a Python job needs that later, such as a deeper analysis of finished calls.

### 7.2 What this means for the design

- **The month's limit is the calls.** 10 calls a day of 3 minutes is 900 minutes a month, which leaves 100 of the 1,000. While building, run the agent on your own computer so it does not use these minutes.
- **The first call can be slow to start.** On the free plan the agent may sleep, and it can take 10 to 20 seconds to wake. The page shows that it is connecting.
- **Google may use what is said.** On the free tier, people at Google may read or hear it, and its terms say not to send personal information. This is why the demo uses made-up names and numbers only.
- **Europe is not allowed on the free tier.** Google's terms ask for a paid plan when the users are in the European Economic Area, Switzerland or the UK. This is the reason for NFR-10.
- **Turn off LiveKit's call recordings,** so that the project saves no sound (R-9).

### 7.3 What to try in T-1

| Service                       | Free limit                              | Why                                                     |
| ----------------------------- | --------------------------------------- | ------------------------------------------------------- |
| `gemini-4-live`               | As above                                | The first choice                                        |
| `gemini-live-1`               | 20 requests a day                       | Newer, but the limit may be too small for a public demo |
| `gemini-transcribe-live-1`    | 50,000 tokens a minute                  | Hearing only. Accepts a list of doctors' names          |
| Groq `whisper-large-v3-turbo` | 100 requests and 2 hours of sound a day | Hearing only, from another company                      |

If hearing alone works better than Gemini Live, use separate parts: `gemini-transcribe-live-1` to hear, Gemini 3.8 Flash to think and Gemini 3.8 Flash TTS to speak. All three have a free tier, and Google lists Egyptian Arabic for its text to speech. Check their daily limits in AI Studio first.

Google lists Arabic for Gemini Live, but does not name Egyptian there. That is what T-1 must find out.

### 7.4 Not used

| Service      | Why                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Azure Speech | Opening an account needs a payment card                                                        |
| Render       | The free server sleeps and takes about a minute to wake, and its free database ends in 30 days |
| Supabase     | A free project stops after a week without use                                                  |

---

## 8. Steps

| Step               | Finished when                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------- |
| 0. Ask clinics     | 3 receptionists told you what callers ask, in their words, and what goes wrong              |
| 1. Test the speech | T-1 is done and one free service gets the day and time right in most sentences              |
| 2. Booking in text | The AI books, changes and cancels correctly in typed chat, and the text situations pass     |
| 3. Add the voice   | A full call works from the browser, with interruption                                       |
| 4. Dashboard       | A voice booking appears live, and callback requests can be handled                          |
| 5. The 50 calls    | The results and mistakes are measured, and so is what a minute would cost on a paid plan    |
| 6. Launch          | It is online with usage limits, a recorded call, a README and a case study in the portfolio |

**Stop point:** if no service in step 1 understands days and times well, build the same system with voice notes on the website: the visitor records a sentence and gets a reply. It stays free, and a delay matters less.

---

## 9. Not in version 1

- A real phone number. It comes next, after the browser calls work well.
- Real clinics and real patient data. That needs paid plans and a legal review of health data first.
- Payments, medical files and prescriptions
- Calling patients first
- More than one clinic branch

---

## 10. Open questions

1. Which 3 clinics can you ask in step 0?
2. Which specialty comes first? Suggestion: dentistry, because the services are clear and easy to explain.
3. Should the voice be a man or a woman, and how formal?
4. If a free plan shrinks or ends, which comes first: fewer calls a day, or another service?
5. Who will make the test calls?

---

## 11. Sources

- [Edesy: Egyptian Arabic voice assistant](https://edesy.in/ai-voice-assistant/global/arabic-egyptian)
- [HumAI: WhatsApp booking for Egyptian clinics](https://humai.it.com/en/whatsapp-booking-clinic-egypt)
- [Entrepreneur: Clusterlab](https://mena.entrepreneur.com/starting-a-business/how-tunisian-born-clusterlab-is-making-voice-ai-smarter-for-the-region)
- [Speechmatics: Arabic speech to text](https://www.speechmatics.com/speech-to-text/arabic), one service to try in T-1

**Free plans**

- [Gemini API prices](https://ai.google.dev/gemini-api/docs/pricing), [limits](https://ai.google.dev/gemini-api/docs/rate-limits), [terms](https://ai.google.dev/gemini-api/terms) and [countries, including Egypt](https://ai.google.dev/gemini-api/docs/available-regions)
- [LiveKit Cloud limits](https://docs.livekit.io/deploy/admin/quotas-and-limits/)
- [Vercel Hobby](https://vercel.com/docs/plans/hobby)
- [Neon plans](https://neon.com/docs/introduction/plans)
- [Groq limits](https://console.groq.com/docs/rate-limits)
- [Render free plan](https://render.com/docs/free)
- [Azure free account](https://azure.microsoft.com/free/free-account-faq)
- [Neon and Supabase compared, written by Neon](https://neon.com/guides/neon-vs-supabase-free-plan)
- [NestJS on Vercel](https://vercel.com/docs/frameworks/backend/nestjs)
