import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { appointmentDto, findAppointments } from '../booking/appointments';
import { nameWords, sameFirstName, sameName } from '../booking/names';
import {
  addPatient,
  correctPatient,
  deletePatient,
  mergePatients,
  requirePatient,
  type PatientSource,
} from '../booking/patients';
import { callbackDto, callDto, type CallbackRow, type CallHead } from '../calls/calls';
import { Clock } from '../clock';
import { at, Database, type Sql } from '../database';
import { ApiError, validationFailed } from '../errors';
import { findTasks } from '../follow-up/tasks';
import type { Role } from '../session/session.service';
import { formatInstant } from '../time/cairo';
import { cleanPhone, dialled, id, personName, phoneInput, text, trimmed } from '../validation';

const PAGE = 50;
const STATUSES = ['needs_follow_up', 'booked', 'missed', 'attended', 'new'] as const;

export const patientSearch = z.strictObject({
  query: text(0, 80),
  status: z.enum(STATUSES).nullable(),
  page: z.int().min(1).max(10_000),
});
export const newPatient = z.strictObject({ name: personName, phone: phoneInput });
export const patientChanges = newPatient
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Send at least one field');
export const newNote = z.strictObject({ text: trimmed(1, 500) });
export const mergeBody = z.strictObject({ fromPatientId: id });

interface PatientRow {
  id: string;
  name: string;
  phone: string;
  source: PatientSource;
  possible_duplicate: boolean;
  created_at: number;
  next_at: number | null;
  last_at: number | null;
  status: (typeof STATUSES)[number];
}

/** Every patient of clinic $1 with a status as it is at $2 (requirements, section 4.2). */
const PATIENTS = `
  SELECT p.*, CASE WHEN waiting THEN 'needs_follow_up' WHEN next_at IS NOT NULL THEN 'booked'
              ELSE coalesce(last_mark, 'new') END AS status
  FROM (
    SELECT id, name, search_name, phone, source, possible_duplicate, created_at,
           (SELECT min(starts_at) FROM appointments a
            WHERE a.clinic_id = $1 AND a.patient_id = patients.id AND a.status = 'booked' AND a.starts_at > $2) AS next_at,
           (SELECT max(starts_at) FROM appointments a
            WHERE a.clinic_id = $1 AND a.patient_id = patients.id AND a.status = 'booked' AND a.starts_at <= $2) AS last_at,
           (SELECT attendance FROM appointments a
            WHERE a.clinic_id = $1 AND a.patient_id = patients.id AND a.attendance IS NOT NULL
            ORDER BY a.starts_at DESC LIMIT 1) AS last_mark,
           EXISTS (SELECT 1 FROM callbacks c
                   WHERE c.clinic_id = $1 AND c.patient_id = patients.id AND c.status <> 'done')
           OR EXISTS (SELECT 1 FROM tasks t
                      WHERE t.clinic_id = $1 AND t.patient_id = patients.id AND t.done_at IS NULL) AS waiting
    FROM patients WHERE clinic_id = $1
  ) AS p`;

@Injectable()
export class PatientsService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async search(clinicId: string, { query, status, page }: z.output<typeof patientSearch>): Promise<object> {
    const digits = dialled(query);
    const isNumber = /^[0-9]+$/.test(digits);
    const like = isNumber ? [digits] : nameWords(query);
    const values = [
      clinicId,
      at(this.clock.now()),
      like.map((part) => `%${part.replace(/[\\%_]/g, '\\$&')}%`),
      status,
    ];
    const found = `(${PATIENTS}) AS found
      WHERE ${isNumber ? 'phone' : 'search_name'} LIKE ALL ($3::text[]) AND ($4::text IS NULL OR status = $4)`;
    const [rows, [count]] = await Promise.all([
      this.db.query<PatientRow>(`SELECT * FROM ${found} ORDER BY search_name, created_at, id LIMIT ${PAGE} OFFSET $5`, [
        ...values,
        (page - 1) * PAGE,
      ]),
      this.db.query<{ total: number }>(`SELECT count(*) AS total FROM ${found}`, values),
    ]);
    return { patients: rows.map(patientDto), total: count!.total };
  }

  async detail(clinicId: string, patientId: string): Promise<object> {
    const now = this.clock.now();
    const patient = await patientNow(this.db, clinicId, patientId, now);
    // An account fits when its name and number do. Unlike the account's own page, this may use them:
    // the staff see every call of the clinic anyway.
    const onPhone = await this.db.query<{ id: string; name: string }>(
      `SELECT a.id, a.name FROM patient_accounts a JOIN patients p USING (clinic_id, phone)
       WHERE clinic_id = $1 AND p.id = $2`,
      [clinicId, patientId],
    );
    const accounts = onPhone.filter((account) => sameName(account.name, patient.name)).map((account) => account.id);
    const [samePhone, appointments, calls, callbacks, tasks, notes] = await Promise.all([
      this.db.query<PatientRow>(
        `SELECT * FROM (${PATIENTS}) AS found WHERE phone = $3 AND id <> $4 ORDER BY created_at, id`,
        [clinicId, at(now), patient.phone, patientId],
      ),
      findAppointments(this.db, clinicId, 'a.patient_id = $2', [patientId]),
      this.db.query<CallHead>(
        `SELECT id, started_at, deadline_at, ended_at, result, summary FROM calls
         WHERE clinic_id = $1 AND id IN (
           SELECT p.call_id FROM proposals p JOIN appointments a ON a.clinic_id = p.clinic_id AND a.id = p.appointment_id
           WHERE p.clinic_id = $1 AND p.status = 'confirmed' AND a.patient_id = $2
           UNION SELECT call_id FROM callbacks WHERE clinic_id = $1 AND patient_id = $2
           UNION SELECT id FROM calls WHERE clinic_id = $1 AND account_id = ANY ($3::uuid[]))
         ORDER BY started_at DESC, id`,
        [clinicId, patientId, accounts],
      ),
      this.db.query<CallbackRow>(
        `SELECT * FROM callbacks WHERE clinic_id = $1 AND patient_id = $2 AND status <> 'done' ORDER BY created_at DESC, id`,
        [clinicId, patientId],
      ),
      findTasks(this.db, clinicId, 't.patient_id = $2', [patientId]),
      this.db.query<NoteRow>(
        'SELECT * FROM patient_notes WHERE clinic_id = $1 AND patient_id = $2 ORDER BY created_at DESC, id',
        [clinicId, patientId],
      ),
    ]);
    const duplicates = samePhone.filter((other) => sameFirstName(other.name, patient.name));
    const isUpcoming = ({ status, start }: (typeof appointments)[number]) => status === 'booked' && start > now;
    return {
      patient,
      duplicates: duplicates.map(patientDto),
      upcoming: appointments.filter(isUpcoming).map(appointmentDto),
      earlier: appointments
        .filter((appointment) => !isUpcoming(appointment))
        .reverse()
        .map(appointmentDto),
      calls: calls.map((call) => callDto(call, now)),
      callbacks: callbacks.map(callbackDto),
      tasks,
      notes: notes.map(noteDto),
    };
  }

  async add(clinicId: string, body: z.output<typeof newPatient>): Promise<object> {
    const details = { name: body.name, phone: cleanPhone(body.phone) };
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) =>
      patientNow(sql, clinicId, await addPatient(sql, clinicId, details, now), now),
    );
  }

  async correct(clinicId: string, patientId: string, body: z.output<typeof patientChanges>): Promise<object> {
    const phone = body.phone === undefined ? undefined : cleanPhone(body.phone);
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await correctPatient(sql, clinicId, patientId, { name: body.name, phone }, now);
      return patientNow(sql, clinicId, patientId, now);
    });
  }

  async addNote(clinicId: string, role: Role, patientId: string, body: z.output<typeof newNote>): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await requirePatient(sql, clinicId, patientId);
      const [note] = await sql.query<NoteRow>(
        `INSERT INTO patient_notes (clinic_id, patient_id, text, role, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [clinicId, patientId, body.text, role, at(now)],
      );
      return noteDto(note!);
    });
  }

  async merge(clinicId: string, keepId: string, fromId: string): Promise<object> {
    if (keepId === fromId) {
      throw validationFailed({ path: 'fromPatientId', problem: 'Cannot merge a patient into themselves' });
    }
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await mergePatients(sql, clinicId, keepId, fromId, now);
      return patientNow(sql, clinicId, keepId, now);
    });
  }

  async remove(clinicId: string, patientId: string): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await deletePatient(sql, clinicId, patientId, now);
      return { deleted: true };
    });
  }
}

async function patientNow(sql: Sql, clinicId: string, patientId: string, now: number): Promise<PatientDto> {
  const [row] = await sql.query<PatientRow>(`SELECT * FROM (${PATIENTS}) AS found WHERE id = $3`, [
    clinicId,
    at(now),
    patientId,
  ]);
  if (!row) throw new ApiError('not_found');
  return patientDto(row);
}

type PatientDto = ReturnType<typeof patientDto>;

function patientDto(row: PatientRow) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    source: row.source,
    createdAt: formatInstant(row.created_at),
    status: row.status,
    possibleDuplicate: row.possible_duplicate,
    nextAppointmentAt: row.next_at === null ? null : formatInstant(row.next_at),
    lastAppointmentAt: row.last_at === null ? null : formatInstant(row.last_at),
  };
}

interface NoteRow {
  id: string;
  text: string;
  role: Role;
  created_at: number;
}

function noteDto(note: NoteRow): object {
  return { id: note.id, text: note.text, role: note.role, createdAt: formatInstant(note.created_at) };
}
