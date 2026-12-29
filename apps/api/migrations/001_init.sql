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
