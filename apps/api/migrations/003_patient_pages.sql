-- Names are searched without the usual differences in Arabic spelling. The same clean-up as
-- `words` in src/booking/names.ts, and a test compares the two.
ALTER TABLE patients ADD COLUMN search_name text NOT NULL GENERATED ALWAYS AS (
  trim(regexp_replace(lower(translate(
    regexp_replace(name, '[\u0640\u064B-\u065F\u0670]', '', 'g'),
    'أإآةى', 'اااهي')), '\s+', ' ', 'g'))
) STORED;

-- Office notes only. Nothing medical belongs here.
CREATE TABLE patient_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id uuid NOT NULL,
  text       text NOT NULL,
  role       text NOT NULL CHECK (role IN ('receptionist','manager')),
  created_at timestamptz NOT NULL,
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id) ON DELETE CASCADE
);
CREATE INDEX patient_notes_by_patient ON patient_notes (clinic_id, patient_id, created_at DESC);

-- Set when the name and number of the request fit one patient. Requests saved before this stay as
-- they are. A call needs no column: its confirmed proposals lead to its patients.
ALTER TABLE callbacks
  ADD COLUMN patient_id uuid,
  ADD FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id) ON DELETE SET NULL (patient_id);
CREATE INDEX callbacks_by_patient ON callbacks (clinic_id, patient_id);
CREATE INDEX proposals_by_appointment ON proposals (clinic_id, appointment_id);

-- What a patient logs in with. Nobody checks that the number is theirs, so an account is never linked
-- to a row of patients: it only shows the calls that were made while logged in.
CREATE TABLE patient_accounts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  name        text NOT NULL,
  phone       text NOT NULL CHECK (phone ~ '^01[0125][0-9]{8}$'),
  password    text NOT NULL,                -- salt and scrypt hash
  tries       integer NOT NULL DEFAULT 0,   -- logins since tries_since that did not end well
  tries_since timestamptz NOT NULL,
  created_at  timestamptz NOT NULL,
  UNIQUE (clinic_id, phone),
  UNIQUE (clinic_id, id)
);

-- Empty for a guest.
ALTER TABLE calls
  ADD COLUMN account_id uuid,
  ADD FOREIGN KEY (clinic_id, account_id) REFERENCES patient_accounts (clinic_id, id) ON DELETE SET NULL (account_id);
CREATE INDEX calls_by_account ON calls (clinic_id, account_id, started_at DESC);
