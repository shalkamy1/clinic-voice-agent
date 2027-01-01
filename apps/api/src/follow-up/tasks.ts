import { at, type Sql } from '../database';
import { formatInstant } from '../time/cairo';

/** What the staff still have to do for a patient (docs/CRM_REQUIREMENTS.md, 3.3). */

export const OUTCOMES = ['reached', 'no_answer', 'booked_again', 'not_interested'] as const;

interface TaskRow {
  id: string;
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  missed_at: number | null;
  text: string | null;
  due_on: string;
  outcome: (typeof OUTCOMES)[number] | null;
  note: string | null;
  created_at: number;
  done_at: number | null;
}

/** `where` is SQL written in this code base, never input. $1 is the clinic. */
export async function findTasks(sql: Sql, clinicId: string, where: string, values: unknown[]): Promise<object[]> {
  const rows = await sql.query<TaskRow>(
    `SELECT t.*, p.name AS patient_name, p.phone AS patient_phone, a.starts_at AS missed_at
     FROM tasks t
     JOIN patients p ON p.clinic_id = t.clinic_id AND p.id = t.patient_id
     LEFT JOIN appointments a ON a.clinic_id = t.clinic_id AND a.id = t.appointment_id
     WHERE t.clinic_id = $1 AND (${where})
     ORDER BY t.done_at DESC NULLS FIRST, t.due_on, t.created_at, t.id`,
    [clinicId, ...values],
  );
  return rows.map(taskDto);
}

function taskDto(task: TaskRow): object {
  return {
    id: task.id,
    patientId: task.patient_id,
    patientName: task.patient_name,
    patientPhone: task.patient_phone,
    reason: task.missed_at === null ? 'by_hand' : 'missed_appointment',
    missedAt: task.missed_at === null ? null : formatInstant(task.missed_at),
    text: task.text,
    dueOn: task.due_on,
    status: task.done_at === null ? 'open' : 'done',
    outcome: task.outcome,
    note: task.note,
    createdAt: formatInstant(task.created_at),
    doneAt: task.done_at === null ? null : formatInstant(task.done_at),
  };
}

/** One task for one missed appointment. The database keeps it at one. */
export async function addMissedTask(
  sql: Sql,
  clinicId: string,
  appointment: { id: string; patientId: string },
  dueOn: string,
  now: number,
): Promise<void> {
  await sql.query(
    `INSERT INTO tasks (clinic_id, patient_id, appointment_id, due_on, created_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (clinic_id, appointment_id) DO NOTHING`,
    [clinicId, appointment.patientId, appointment.id, dueOn, at(now)],
  );
}

/** A task that somebody closed stays: it says what they did. */
export async function removeMissedTask(sql: Sql, clinicId: string, appointmentId: string): Promise<void> {
  await sql.query('DELETE FROM tasks WHERE clinic_id = $1 AND appointment_id = $2 AND done_at IS NULL', [
    clinicId,
    appointmentId,
  ]);
}
