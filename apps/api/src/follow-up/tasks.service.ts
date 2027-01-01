import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { requirePatient } from '../booking/patients';
import { followUpCallbackDto, type CallbackRow } from '../calls/calls';
import { at, Database, type Sql } from '../database';
import { ApiError, validationFailed } from '../errors';
import { addDays, cairoDate } from '../time/cairo';
import { localDate, trimmed } from '../validation';
import { findTasks, OUTCOMES } from './tasks';

const FURTHEST_DAYS = 365;

export const newTask = z.strictObject({ text: trimmed(1, 200), dueOn: localDate });
export const taskMove = newTask.pick({ dueOn: true });
export const taskEnd = z.strictObject({ outcome: z.enum(OUTCOMES), note: trimmed(1, 500).nullable() });

@Injectable()
export class TasksService {
  constructor(private readonly db: Database) {}

  async followUp(clinicId: string): Promise<object> {
    const [callbacks, tasks] = await Promise.all([
      this.db.query<CallbackRow>(
        `SELECT * FROM callbacks WHERE clinic_id = $1
         ORDER BY CASE WHEN reason = 'emergency' AND status <> 'done' THEN 0
                       WHEN status = 'new' THEN 1 WHEN status = 'called' THEN 2 ELSE 3 END,
                  created_at DESC, id`,
        [clinicId],
      ),
      findTasks(this.db, clinicId, 'true', []),
    ]);
    return { callbacks: callbacks.map(followUpCallbackDto), tasks };
  }

  async add(clinicId: string, patientId: string, { text, dueOn }: z.output<typeof newTask>): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await requirePatient(sql, clinicId, patientId);
      checkDue(dueOn, now);
      const [row] = await sql.query<{ id: string }>(
        `INSERT INTO tasks (clinic_id, patient_id, text, due_on, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [clinicId, patientId, text, dueOn, at(now)],
      );
      return taskNow(sql, clinicId, row!.id);
    });
  }

  async move(clinicId: string, taskId: string, { dueOn }: z.output<typeof taskMove>): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await requireOpen(sql, clinicId, taskId);
      checkDue(dueOn, now);
      await sql.query('UPDATE tasks SET due_on = $3 WHERE clinic_id = $1 AND id = $2', [clinicId, taskId, dueOn]);
      return taskNow(sql, clinicId, taskId);
    });
  }

  async close(clinicId: string, taskId: string, { outcome, note }: z.output<typeof taskEnd>): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      await requireOpen(sql, clinicId, taskId);
      await sql.query('UPDATE tasks SET outcome = $3, note = $4, done_at = $5 WHERE clinic_id = $1 AND id = $2', [
        clinicId,
        taskId,
        outcome,
        note,
        at(now),
      ]);
      return taskNow(sql, clinicId, taskId);
    });
  }
}

async function taskNow(sql: Sql, clinicId: string, taskId: string): Promise<object> {
  return (await findTasks(sql, clinicId, 't.id = $2', [taskId]))[0]!;
}

async function requireOpen(sql: Sql, clinicId: string, taskId: string): Promise<void> {
  const [task] = await sql.query<{ open: boolean }>(
    'SELECT done_at IS NULL AS open FROM tasks WHERE clinic_id = $1 AND id = $2',
    [clinicId, taskId],
  );
  if (!task) throw new ApiError('not_found');
  if (!task.open) throw new ApiError('task_closed');
}

function checkDue(dueOn: string, now: number): void {
  const today = cairoDate(now);
  if (dueOn < today || dueOn > addDays(today, FURTHEST_DAYS)) {
    throw validationFailed({ path: 'dueOn', problem: `Must be from today to ${FURTHEST_DAYS} days ahead` });
  }
}
