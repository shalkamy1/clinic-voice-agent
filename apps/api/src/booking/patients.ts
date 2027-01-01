import { at, type Sql } from '../database';
import { ApiError } from '../errors';
import { sameFirstName, sameName } from './names';

/**
 * Which patient an appointment belongs to (docs/CRM_REQUIREMENTS.md, section 4.1). Call these in
 * `writeClinic`, where writes to one clinic take turns, so that parallel bookings find each other's
 * patient.
 */

export interface PatientDetails {
  name: string;
  phone: string;
}
export type PatientSource = 'ai' | 'dashboard' | 'seed';

interface PatientRow {
  id: string;
  name: string;
}

function onPhone(sql: Sql, clinicId: string, phone: string): Promise<PatientRow[]> {
  return sql.query<PatientRow>('SELECT id, name FROM patients WHERE clinic_id = $1 AND phone = $2', [clinicId, phone]);
}

/** The one patient with this full name and number. Two of them are not clear, so that gives none. */
function onlyMatch(patients: PatientRow[], name: string): PatientRow | undefined {
  const matches = patients.filter((patient) => sameName(patient.name, name));
  return matches.length === 1 ? matches[0] : undefined;
}

async function insertPatient(
  sql: Sql,
  clinicId: string,
  { name, phone }: PatientDetails,
  source: PatientSource,
  known: PatientRow[],
  now: number,
): Promise<string> {
  const possibleDuplicate = known.some((patient) => sameFirstName(patient.name, name));
  const [row] = await sql.query<{ id: string }>(
    `INSERT INTO patients (clinic_id, name, phone, source, possible_duplicate, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [clinicId, name, phone, source, possibleDuplicate, at(now)],
  );
  return row!.id;
}

/** Finds the patient of a new booking, or makes one. */
export async function patientFor(
  sql: Sql,
  clinicId: string,
  details: PatientDetails,
  source: PatientSource,
  now: number,
): Promise<string> {
  const known = await onPhone(sql, clinicId, details.phone);
  return onlyMatch(known, details.name)?.id ?? insertPatient(sql, clinicId, details, source, known, now);
}

/**
 * The patient after the name or number on an appointment was changed. A patient with no other
 * appointment is corrected. Otherwise the change is about someone else, and the patient stays as it was.
 */
export async function patientAfterChange(
  sql: Sql,
  clinicId: string,
  appointmentId: string,
  details: PatientDetails,
  now: number,
): Promise<string> {
  const [current] = await sql.query<{ id: string; alone: boolean }>(
    `SELECT a.patient_id AS id,
            NOT EXISTS (SELECT 1 FROM appointments o
                        WHERE o.clinic_id = a.clinic_id AND o.patient_id = a.patient_id AND o.id <> a.id) AS alone
     FROM appointments a WHERE a.clinic_id = $1 AND a.id = $2`,
    [clinicId, appointmentId],
  );
  const { id, alone } = current!;
  const known = await onPhone(sql, clinicId, details.phone);
  const others = known.filter((patient) => patient.id !== id);
  const match = onlyMatch(others, details.name);
  const isCurrent = known.some((patient) => patient.id === id && sameName(patient.name, details.name));
  if (match && !isCurrent) return match.id;
  if (alone) {
    await sql.query(
      'UPDATE patients SET name = $3, phone = $4, possible_duplicate = $5 WHERE clinic_id = $1 AND id = $2',
      [clinicId, id, details.name, details.phone, others.some((patient) => sameFirstName(patient.name, details.name))],
    );
    return id;
  }
  return isCurrent ? id : insertPatient(sql, clinicId, details, 'dashboard', known, now);
}

export async function requirePatient(sql: Sql, clinicId: string, id: string): Promise<PatientDetails & { id: string }> {
  const [patient] = await sql.query<PatientDetails & { id: string }>(
    'SELECT id, name, phone FROM patients WHERE clinic_id = $1 AND id = $2',
    [clinicId, id],
  );
  if (!patient) throw new ApiError('not_found');
  return patient;
}

/** The patient that a name and number fit, for a request that must not make a new one. */
export async function knownPatient(sql: Sql, clinicId: string, name: string | null, phone: string | null) {
  if (name === null || phone === null) return undefined;
  return onlyMatch(await onPhone(sql, clinicId, phone), name)?.id;
}

function refuseTwin(patients: PatientRow[], name: string): void {
  const twin = patients.find((patient) => sameName(patient.name, name));
  if (twin) throw new ApiError('patient_exists', { patientId: twin.id });
}

/** Adds a patient that staff typed, unless the same name and number are already there. */
export async function addPatient(sql: Sql, clinicId: string, details: PatientDetails, now: number): Promise<string> {
  const known = await onPhone(sql, clinicId, details.phone);
  refuseTwin(known, details.name);
  return insertPatient(sql, clinicId, details, 'dashboard', known, now);
}

/** Upcoming appointments follow the correction. The others keep what they were booked with. */
export async function correctPatient(
  sql: Sql,
  clinicId: string,
  id: string,
  changes: Partial<Record<keyof PatientDetails, string | undefined>>,
  now: number,
): Promise<void> {
  const old = await requirePatient(sql, clinicId, id);
  const name = changes.name ?? old.name;
  const phone = changes.phone ?? old.phone;
  const others = (await onPhone(sql, clinicId, phone)).filter((patient) => patient.id !== id);
  // Only the spelling of a patient who already had a twin may still be corrected.
  if (phone !== old.phone || !sameName(name, old.name)) refuseTwin(others, name);
  if (phone !== old.phone || !sameFirstName(name, old.name)) {
    await sql.query('UPDATE patients SET possible_duplicate = $3 WHERE clinic_id = $1 AND id = $2', [
      clinicId,
      id,
      others.some((patient) => sameFirstName(patient.name, name)),
    ]);
  }
  await sql.query('UPDATE patients SET name = $3, phone = $4 WHERE clinic_id = $1 AND id = $2', [clinicId, id, name, phone]);
  await sql.query(
    `UPDATE appointments SET patient_name = $3, patient_phone = $4
     WHERE clinic_id = $1 AND patient_id = $2 AND status = 'booked' AND starts_at > $5`,
    [clinicId, id, name, phone, at(now)],
  );
}

/** Updates possible_duplicate flags for every patient sharing a phone number in this clinic. */
async function recomputeDuplicates(sql: Sql, clinicId: string, phone: string): Promise<void> {
  const rows = await sql.query<{ id: string; name: string; possible_duplicate: boolean }>(
    'SELECT id, name, possible_duplicate FROM patients WHERE clinic_id = $1 AND phone = $2 ORDER BY created_at, id',
    [clinicId, phone],
  );
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const dup = rows.slice(0, i).some((earlier) => sameFirstName(earlier.name, row.name));
    if (dup !== row.possible_duplicate) {
      await sql.query('UPDATE patients SET possible_duplicate = $3 WHERE clinic_id = $1 AND id = $2', [
        clinicId,
        row.id,
        dup,
      ]);
    }
  }
}

/**
 * Merges `fromId` into `keepId` inside the caller's `writeClinic` transaction.
 * Upcoming booked appointments adopt the kept record's name/phone; past and cancelled ones keep what they had.
 */
export async function mergePatients(
  sql: Sql,
  clinicId: string,
  keepId: string,
  fromId: string,
  now: number,
): Promise<void> {
  const keep = await requirePatient(sql, clinicId, keepId);
  const from = await requirePatient(sql, clinicId, fromId);
  await sql.query(
    `UPDATE appointments
     SET patient_id = $3,
         patient_name = CASE WHEN status = 'booked' AND starts_at > $4 THEN $5 ELSE patient_name END,
         patient_phone = CASE WHEN status = 'booked' AND starts_at > $4 THEN $6 ELSE patient_phone END
     WHERE clinic_id = $1 AND patient_id = $2`,
    [clinicId, fromId, keepId, at(now), keep.name, keep.phone],
  );
  await sql.query('UPDATE patient_notes SET patient_id = $3 WHERE clinic_id = $1 AND patient_id = $2', [
    clinicId,
    fromId,
    keepId,
  ]);
  await sql.query('UPDATE tasks SET patient_id = $3 WHERE clinic_id = $1 AND patient_id = $2', [
    clinicId,
    fromId,
    keepId,
  ]);
  await sql.query('UPDATE callbacks SET patient_id = $3 WHERE clinic_id = $1 AND patient_id = $2', [
    clinicId,
    fromId,
    keepId,
  ]);
  await sql.query('DELETE FROM patients WHERE clinic_id = $1 AND id = $2', [clinicId, fromId]);
  await recomputeDuplicates(sql, clinicId, keep.phone);
  if (from.phone !== keep.phone) await recomputeDuplicates(sql, clinicId, from.phone);
}

/**
 * Deletes a patient along with past/cancelled appointments, notes and tasks.
 * Refused while an upcoming booked appointment exists. Calls stay intact without a patient link.
 */
export async function deletePatient(sql: Sql, clinicId: string, patientId: string, now: number): Promise<void> {
  const patient = await requirePatient(sql, clinicId, patientId);
  const upcoming = await sql.query(
    `SELECT 1 FROM appointments
     WHERE clinic_id = $1 AND patient_id = $2 AND status = 'booked' AND starts_at > $3 LIMIT 1`,
    [clinicId, patientId, at(now)],
  );
  if (upcoming.length > 0) throw new ApiError('patient_has_appointments');
  await sql.query('DELETE FROM appointments WHERE clinic_id = $1 AND patient_id = $2', [clinicId, patientId]);
  await sql.query('DELETE FROM patients WHERE clinic_id = $1 AND id = $2', [clinicId, patientId]);
  await recomputeDuplicates(sql, clinicId, patient.phone);
}
