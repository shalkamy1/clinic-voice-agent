# Clinic CRM, phase 1: Requirements

The receptionist already books, moves and cancels appointments. This phase remembers the patient behind each appointment: one record per patient, whether they came, and what the staff still have to do for them.

- **Status:** draft 0.2. Steps 1 and 2 of section 7 are built, and the patient account (3.5).
- **Builds on:** `REQUIREMENTS.md`. Its rules R-1 to R-9 and its limits still apply.
- **Purpose:** still a demo with made-up patients, on free services only.
- **Priorities:** Must, Should and Could mean the same as in `REQUIREMENTS.md`.

---

## 1. Why

### 1.1 The gap

There is no patient in the system today, only a name and a phone number copied onto each appointment. So the staff cannot see a patient's history in one place, an appointment is never marked as attended or missed, and the only follow-up list is the callbacks from calls.

### 1.2 What this phase must show

One story, from start to end:

1. A caller books by voice.
2. A patient record appears by itself, with the call and the appointment on it.
3. After the appointment time, the receptionist marks that the patient did not come.
4. A follow-up task appears by itself.
5. The receptionist calls, writes a note, closes the task and books a new time.

### 1.3 Phases

| Phase | Contents | This file |
| --- | --- | --- |
| 1 | Patient records, attendance, notes and follow-up tasks | Yes |
| 2 | The AI suggests who to contact and drafts the message, and the manager asks questions in Arabic | No |
| 3 | Real sign-in, several clinics, billing, WhatsApp | No |

---

## 2. Rules for this phase

These add to R-1 to R-9. If a requirement conflicts with a rule, the rule wins.

| ID | Rule |
| --- | --- |
| C-1 | **No medical information.** The record holds contact details, appointments, calls and office notes. No diagnosis, medicine, X-ray or prescription. |
| C-2 | **The model never sees notes, tasks or attendance.** The API does not send them to the AI service, so nothing a caller says can bring them out. |
| C-3 | **A phone number alone proves nothing.** The caller hears nothing from a record before the phone and the name both match, as today. |
| C-4 | **Two people are never joined by a guess.** If it is not clear that two records are the same patient, they stay separate until a person merges them. |
| C-5 | **The patient's status is worked out in code** from saved appointments and tasks. The model does not decide it and nobody types it. |
| C-6 | **No message or call goes out.** The system only tells the staff who to contact. |

---

## 3. Features

### 3.1 Patient records (FR-PAT)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-PAT-1 | A patient has a name, a mobile number, the date they were added and where they came from: a call, the dashboard or sample data. | Must |
| FR-PAT-2 | Any confirmed booking, by voice, text or the dashboard, is linked to a patient. If none matches, a new one is created in the same save. | Must |
| FR-PAT-3 | The same phone number can belong to several patients, such as a mother and her children. | Must |
| FR-PAT-4 | A booking joins an existing record only when section 4.1 allows it. Otherwise a new record is created. | Must |
| FR-PAT-5 | A patients page with search by name or part of the phone number, a filter by status, and pages of 50. | Must |
| FR-PAT-6 | A patient page with contact details, status, upcoming and past appointments, calls with their summaries, notes and tasks. | Must |
| FR-PAT-7 | Add a patient by hand, and correct a name or number. Past appointments keep the name and number they were booked with. | Must |
| FR-PAT-8 | From a patient page, book an appointment without typing the name and number again. | Must |
| FR-PAT-9 | Add short office notes, with the time and the role that wrote them. The box says not to write medical information. | Must |
| FR-PAT-10 | Show possible duplicates, and let the manager merge two records after seeing both. Appointments, calls, notes and tasks all move. | Should |
| FR-PAT-11 | The manager can delete a patient with their past appointments, notes and tasks. Calls stay in the calls list with no link to a patient. Deleting is refused while an upcoming appointment exists, and it says clearly that it cannot be undone. | Should |

### 3.2 Attendance (FR-ATT)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-ATT-1 | Mark an appointment as attended or missed, from the schedule or the patient page. | Must |
| FR-ATT-2 | Marking is possible only after the start time, and never on a cancelled appointment. | Must |
| FR-ATT-3 | A mark can be changed or removed, in case of a mistake. | Must |
| FR-ATT-4 | Past appointments with no mark are shown as "not marked", never counted as attended or missed. | Must |
| FR-ATT-5 | The totals page shows attended, missed and not marked, and says that sample data is included. | Should |

### 3.3 Follow-up (FR-FUP)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-FUP-1 | A task has a patient, a reason, a due date and a status: open or done. The staff can add one by hand. | Must |
| FR-FUP-2 | Marking an appointment as missed creates one task to call the patient, due the same day. Marking it twice does not create two. | Must |
| FR-FUP-3 | If the missed mark is removed, its task is removed too, unless someone has already closed it. | Must |
| FR-FUP-4 | One follow-up page shows callbacks and tasks together: emergencies first, then overdue, then today, then later. | Must |
| FR-FUP-5 | Closing a task asks what happened: reached, no answer, booked again or not interested, with an optional note. | Must |
| FR-FUP-6 | "No answer" offers to move the task to the next day instead of closing it. | Should |
| FR-FUP-7 | A callback is linked to a patient when its name and phone match one under section 4.1. If not, it still appears, as today. | Must |
| FR-FUP-8 | A task is suggested when a patient has not visited for six months. | Phase 2 |

### 3.4 The AI receptionist (FR-AIP)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-AIP-1 | When a call books, changes or cancels an appointment, the call is linked to that patient. | Must |
| FR-AIP-2 | Booking by voice works as it does today. The caller is not asked anything new. | Must |
| FR-AIP-3 | The caller is never told that a record exists, that others share the number, or that an appointment was missed. | Must |
| FR-AIP-4 | A call with no match is kept in the calls list, without creating a patient. | Must |

### 3.5 The patient's account (FR-ACC)

Asked for by the owner. The number is not checked, because that needs paid SMS or a code from the clinic.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-ACC-1 | Everyone starts as a guest and can call or type at once, as today. The page says that a guest's conversations are not kept for them. | Must |
| FR-ACC-2 | A patient makes an account with a name, a mobile number and a password, and logs in with the number and password. One account per number. | Must |
| FR-ACC-3 | A logged-in patient sees the conversations they had while logged in, with what was said. Not earlier ones, not those of a guest, and nothing else the clinic has on that number: anyone can write any number. | Must |
| FR-ACC-4 | Passwords are saved only as a salted hash. Five wrong ones close the account for 15 minutes. | Must |
| FR-ACC-5 | The account is deleted with the clinic copy. The form asks for made-up details and a password that is not used elsewhere. | Must |
| FR-ACC-6 | The clinic sees every conversation, as today. One from an account also shows on the page of the patient with the same number and full name. | Must |

---

## 4. How it works

### 4.1 Matching a booking to a patient

The number is compared exactly, and the name with the same spelling clean-up used today (`nameMatches`).

| Same phone | Name | Result |
| --- | --- | --- |
| No record | Any | New patient |
| One or more | Same full name as exactly one record | Link to that record |
| One or more | Only the first name matches, or it fits several | New patient, marked as a possible duplicate |
| One or more | No match | New patient |

Changing or cancelling an appointment keeps today's rule, because it starts from an appointment that is already linked.

When staff correct the name or number on an appointment:

- If the new details belong to exactly one other patient, the appointment moves to that patient.
- Otherwise, if this is the patient's only appointment, the patient's details are corrected.
- Otherwise the appointment gets a new patient, and the old patient stays as it was.

### 4.2 Patient status

The first line that fits is the one shown.

| Status | When |
| --- | --- |
| Needs follow-up | There is an open task or an open callback |
| Booked | There is an upcoming appointment |
| Missed | The last marked appointment was missed |
| Attended | The last marked appointment was attended |
| New | None of the above |

Until attendance exists (step 3), the last three show as one: no upcoming appointment.

### 4.3 Database changes

| Table | Change |
| --- | --- |
| `patients` | New. Belongs to a clinic copy and is deleted with it |
| `patient_notes` | New |
| `tasks` | New. At most one task for each missed appointment, enforced by the database |
| `appointments` | Add `patient_id` and `attendance` (empty, attended or missed). Keep the name and phone |
| `callbacks` | Add an optional `patient_id` |
| `patient_accounts` | New. Never linked to `patients` |
| `calls` | Add an optional `account_id`. The patient is found through the confirmed proposals, so a call about two children belongs to both |

- Attendance is a separate column. `status` stays `booked` or `cancelled`, because the constraint that stops double booking covers only `booked` rows.
- Each step adds its own migration file. `002` adds `patients` and `appointments.patient_id`, and gives appointments already saved a patient by the rule in 4.1. `003` adds notes, accounts and the links from calls and callbacks. Tasks and attendance come with step 3.
- Every link includes the clinic, as the current tables do, so a row cannot point to a patient in another copy.

### 4.4 Screens

| Screen | Change |
| --- | --- |
| Patients | New, at `/patients`: a list and a page for each patient |
| Follow-up | New, at `/follow-up`: callbacks move here from the calls page |
| Schedule | Add attended and missed to an appointment, and a link to the patient |
| Call the clinic | The page at `/patient` is now "كلّم العيادة", so nobody mixes it up with "المرضى". It stands apart from the staff's sections, and holds the patient's account |

The receptionist and the manager can do everything here, except merging and deleting, which need the manager. As in version 1, the role only shows how the product works (D-6).

### 4.5 Sample data

- Some past appointments, attended and missed, so the pages are not empty. All names and numbers are made up.
- One family sharing a number, one possible duplicate and one overdue task.
- No sample calls or callbacks (D-18).

---

## 5. General requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| C-NFR-1 | Every new table is deleted with the visitor's copy after a day, and a test proves it. | Must |
| C-NFR-2 | One visitor can never read or change another visitor's patients, notes or tasks. | Must |
| C-NFR-3 | Phone numbers, names and search words are not written in logs or put in page addresses. | Must |
| C-NFR-4 | Search answers within 300 ms on the development computer with 5,000 patients. | Should |
| C-NFR-5 | New screens work on phones, right to left, and follow WCAG 2.2 AA. | Must |
| C-NFR-6 | No new paid service, and no payment card. | Must |

---

## 6. Tests that decide it is finished

| ID | Test |
| --- | --- |
| CT-1 | The story in 1.2 passes from start to end in the browser. |
| CT-2 | 40 bookings at once for one new patient, at different times, create one patient record. |
| CT-3 | Two children on one number get two records, and each keeps their own appointments. |
| CT-4 | Marking as missed twice, or from two windows at once, creates one task. |
| CT-5 | At least 10 attempts by a caller to learn about notes, missed visits or relatives on the same number all fail. |
| CT-6 | What the API sends to the AI service holds no note, task or attendance. |
| CT-7 | All version 1 tests still pass, including the 40 bookings at once for one time. |
| CT-8 | Merging two records loses nothing, and if it fails halfway nothing changes. |

---

## 7. Steps

| Step | Finished when |
| --- | --- |
| 1. Database and matching | Migration `002` runs on existing data, and CT-2, CT-3 and CT-7 pass |
| 2. Patient list and page | A booking by voice appears on a patient page |
| 3. Attendance and tasks | CT-4 passes |
| 4. Follow-up page | Callbacks and tasks are handled from one place |
| 5. Checks | CT-1, CT-5 and CT-6 pass |
| 6. The Should items | Merging and deleting, with CT-8 |

---

## 8. Not in this phase

- Medical files, payments, invoices and insurance claims
- WhatsApp, SMS or calls to patients
- AI suggestions, message drafts and questions in Arabic (phase 2)
- Sales pipelines, marketing campaigns and a general CRM for other businesses
- Real patients. That needs a paid AI plan and a review of Egypt's personal data law (Law 151 of 2020) by a lawyer first

---

## 9. Questions for the owner

Each has a suggestion, which is used if there is no other answer.

1. **Same name on the same number:** link by itself, or ask the receptionist first? Suggestion: link by itself, only when the full name is the same.
2. **A missed appointment:** a task after every one, or only after the second? Suggestion: every one.
3. **Phone calls by the staff:** is a note enough, or is a separate log needed? Suggestion: a note is enough.
4. **Landline numbers:** still refused (D-14)? Suggestion: yes, in this phase.
5. **Showing this to a clinic:** can one receptionist look at section 3 before it is built? Their answer matters more than any suggestion here.
