-- Empty means that nobody marked it. `status` stays as it was, because the constraint that stops
-- double booking covers only booked rows.
ALTER TABLE appointments
  ADD COLUMN attendance text CHECK (attendance IN ('attended','missed')),
  ADD CHECK (attendance IS NULL OR status = 'booked');

-- What the staff still have to do for a patient.
CREATE TABLE tasks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id      uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id     uuid NOT NULL,
  appointment_id uuid,                -- the missed one. Empty when staff added the task
  text           text,                -- what staff wrote. Empty for a missed appointment
  due_on         date NOT NULL,
  outcome        text CHECK (outcome IN ('reached','no_answer','booked_again','not_interested')),
  note           text,
  created_at     timestamptz NOT NULL,
  done_at        timestamptz,
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id) ON DELETE CASCADE,
  FOREIGN KEY (clinic_id, appointment_id) REFERENCES appointments (clinic_id, id) ON DELETE CASCADE,
  -- FR-FUP-2: one task for one missed appointment, however often and from wherever it is marked.
  UNIQUE (clinic_id, appointment_id),
  CHECK ((appointment_id IS NULL) = (text IS NOT NULL)),
  CHECK ((done_at IS NULL) = (outcome IS NULL)),
  CHECK (note IS NULL OR done_at IS NOT NULL)
);
CREATE INDEX tasks_by_patient ON tasks (clinic_id, patient_id);
