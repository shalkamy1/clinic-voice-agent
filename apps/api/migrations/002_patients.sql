-- One record for each patient. Two people can share a phone number.
CREATE TABLE patients (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id          uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  name               text NOT NULL,
  phone              text NOT NULL CHECK (phone ~ '^01[0125][0-9]{8}$'),
  source             text NOT NULL CHECK (source IN ('ai','dashboard','seed')),
  -- Shares a number and a first name with an older patient. A person decides if they are the same.
  possible_duplicate boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL,
  UNIQUE (clinic_id, id)
);
CREATE INDEX patients_by_phone ON patients (clinic_id, phone);

ALTER TABLE appointments ADD COLUMN patient_id uuid;

-- Appointments that are already saved: one patient for each full name on each number. The names are
-- cleaned up as in src/booking/names.ts.
CREATE TEMP TABLE old_patients ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, clinic_id, phone, key,
       (array_agg(name ORDER BY starts_at, appointment_id))[1] AS name,
       (array_agg(source ORDER BY starts_at, appointment_id))[1] AS source,
       array_agg(appointment_id) AS appointments,
       min(starts_at) AS first_at
FROM (
  SELECT id AS appointment_id, clinic_id, patient_name AS name, patient_phone AS phone, source, starts_at,
         trim(regexp_replace(lower(translate(
           regexp_replace(patient_name, '[\u0640\u064B-\u065F\u0670]', '', 'g'),
           'أإآةى', 'اااهي')), '\s+', ' ', 'g')) AS key
  FROM appointments
) AS a
GROUP BY clinic_id, phone, key;

INSERT INTO patients (id, clinic_id, name, phone, source, possible_duplicate, created_at)
SELECT p.id, p.clinic_id, p.name, p.phone, p.source,
       row_number() OVER (PARTITION BY p.clinic_id, p.phone, split_part(p.key, ' ', 1) ORDER BY p.first_at, p.id) > 1,
       c.created_at
FROM old_patients p JOIN clinics c ON c.id = p.clinic_id;

UPDATE appointments a SET patient_id = p.id FROM old_patients p WHERE a.id = ANY (p.appointments);

ALTER TABLE appointments
  ALTER COLUMN patient_id SET NOT NULL,
  -- No cascade: deleting a patient must never take appointments with it by surprise.
  ADD FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, id);
CREATE INDEX appointments_by_patient ON appointments (clinic_id, patient_id);
