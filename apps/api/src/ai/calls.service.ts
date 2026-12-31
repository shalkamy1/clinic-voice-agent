import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { appointmentSlotDto, findAppointments } from '../booking/appointments';
import { activeDoctor, loadCalendar, slotDto } from '../booking/calendar';
import { answerTimes } from '../booking/spoken';
import { when } from '../booking/when';
import {
  callbackDto,
  callDetail,
  CALLBACK_REASONS,
  confirmedProposals,
  findCallback,
  findLiveCall,
  type CallbackRow,
  type CallRow,
  type EndReason,
  type ProposalKind,
} from '../calls/calls';
import { Clock } from '../clock';
import { CONFIG, type Config } from '../config';
import { at, Database, type ClinicWrite, type Sql } from '../database';
import { ApiError } from '../errors';
import { readSettings } from '../settings/settings';
import { specialtyCode } from '../settings/settings.service';
import { addDays, cairoDate, formatInstant, fromWall } from '../time/cairo';
import { characters, cleanPhone, id, instant, personName, phoneInput, readPhone, storable, text } from '../validation';
import { nameMatches } from '../booking/names';
import { knownPatient } from '../booking/patients';

/** How long after its deadline a call still accepts everything. */
const GRACE = 15_000;
const MAX_FAILED_SEARCHES = 3;
const CALLBACK_SUMMARY_LIMIT = 1000;
const USAGE_LOCK = 1;

export const startBody = z.strictObject({ clinicId: id, accountId: id.optional() });
export const timesBody = z
  .strictObject({ doctorId: id.optional(), specialty: specialtyCode.optional(), when })
  .refine((body) => (body.doctorId === undefined) !== (body.specialty === undefined), {
    error: 'Send exactly one of doctorId and specialty',
  });
export const searchBody = z.strictObject({ phone: phoneInput, name: personName });
/** Only a broken request is refused. A name, phone or summary that cannot be used never is. */
export const callbackBody = z.strictObject({
  reason: z.enum(CALLBACK_REASONS),
  summary: z.string(),
  name: z.string().nullish(),
  phone: z.string().nullish(),
});
const milliseconds = z.int().min(0).nullable();
export const endBody = z.strictObject({
  endReason: z.enum(['completed', 'caller_left', 'silence', 'time_limit', 'error']),
  summary: text(0, 1000),
  transcript: z
    .array(
      z.strictObject({
        speaker: z.enum(['caller', 'assistant']),
        text: text(1, 2000),
        at: instant.transform(formatInstant),
        hearingMs: milliseconds,
        thinkingMs: milliseconds,
        speakingMs: milliseconds,
      }),
    )
    .max(300),
});

/** `call_ended` once the call has ended, or 15 seconds after its deadline. */
export function requireOpen(call: CallRow, now: number): void {
  if (call.ended_at !== null || now >= call.deadline_at + GRACE) throw new ApiError('call_ended');
}

/** Closes the pending proposal, if there is one. */
export async function supersedePending(sql: Sql, callId: string): Promise<boolean> {
  const closed = await sql.query(
    `UPDATE proposals SET status = 'superseded' WHERE call_id = $1 AND status = 'pending' RETURNING id`,
    [callId],
  );
  return closed.length > 0;
}

@Injectable()
export class CallsService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** A write in the clinic copy that the call belongs to. The call is read again inside it. */
  async write<T>(callId: string, work: (write: ClinicWrite, call: CallRow) => Promise<T>): Promise<T> {
    const known = await findLiveCall(this.db, callId, this.clock.now());
    if (!known) throw new ApiError('call_not_found');
    return this.db.writeClinic(known.clinic_id, 'call_not_found', async (write) => {
      const call = await findLiveCall(write.sql, callId, write.now);
      if (!call) throw new ApiError('call_not_found');
      return work(write, call);
    });
  }

  async start(
    callId: string,
    { clinicId, accountId }: z.output<typeof startBody>,
  ): Promise<{ created: boolean; body: object }> {
    return this.db.writeClinic(clinicId, 'clinic_not_found', async ({ sql, now, unchanged }) => {
      const [existing] = await sql.query<CallRow>('SELECT * FROM calls WHERE id = $1', [callId]);
      if (existing) {
        if (existing.clinic_id !== clinicId) throw new ApiError('call_id_taken');
        requireOpen(existing, now);
        return unchanged({ created: false, body: await this.startedDto(sql, existing, now) });
      }

      await this.useOneCall(sql, clinicId, now);
      const [call] = await sql.query<CallRow>(
        `INSERT INTO calls (id, clinic_id, started_at, deadline_at, account_id)
         VALUES ($1, $2, $3, $4, (SELECT id FROM patient_accounts WHERE clinic_id = $2 AND id = $5))
         ON CONFLICT (id) DO NOTHING RETURNING *`,
        [callId, clinicId, at(now), at(now + this.config.callMaxSeconds * 1000), accountId],
      );
      // Another clinic copy took the ID after the check above. Calls of one copy take turns.
      if (!call) throw new ApiError('call_id_taken');
      return { created: true, body: await this.startedDto(sql, call, now) };
    });
  }

  /** Counts one call against both daily limits, or refuses it (section 9). */
  private async useOneCall(sql: Sql, clinicId: string, now: number): Promise<void> {
    await sql.query('SELECT pg_advisory_xact_lock($1)', [USAGE_LOCK]);
    const today = cairoDate(now);
    const [used] = await sql.query<{ visitor_id: string; by_visitor: number; by_all: number }>(
      `SELECT k.visitor_id,
              (SELECT coalesce(sum(calls), 0) FROM call_usage WHERE day = $2 AND visitor_id = k.visitor_id) AS by_visitor,
              (SELECT coalesce(sum(calls), 0) FROM call_usage WHERE day = $2) AS by_all
       FROM clinics k WHERE k.id = $1`,
      [clinicId, today],
    );
    const details = { resetsAt: formatInstant(fromWall(addDays(today, 1), 0)) };
    if (used!.by_visitor >= this.config.callsPerVisitorPerDay) throw new ApiError('visitor_limit_reached', details);
    if (used!.by_all >= this.config.callsPerDay) throw new ApiError('daily_limit_reached', details);
    await sql.query(
      `INSERT INTO call_usage AS u (day, visitor_id, calls) VALUES ($1, $2, 1)
       ON CONFLICT (day, visitor_id) DO UPDATE SET calls = u.calls + 1`,
      [today, used!.visitor_id],
    );
  }

  private async startedDto(sql: Sql, call: CallRow, now: number): Promise<object> {
    return {
      callId: call.id,
      startedAt: formatInstant(call.started_at),
      deadlineAt: formatInstant(call.deadline_at),
      clinic: await readSettings(sql, call.clinic_id, cairoDate(now)),
    };
  }

  /** Changes nothing, so it does not wait for writes. */
  async findTimes(callId: string, body: z.output<typeof timesBody>): Promise<object> {
    const now = this.clock.now();
    const call = await findLiveCall(this.db, callId, now);
    if (!call) throw new ApiError('call_not_found');
    requireOpen(call, now);

    const calendar = await loadCalendar(this.db, call.clinic_id, now);
    const doctors = body.doctorId
      ? [activeDoctor(calendar, body.doctorId)]
      : calendar.doctors.filter((doctor) => doctor.specialty === body.specialty);
    if (doctors.length === 0) throw new ApiError('not_found');

    const answer = answerTimes(calendar, doctors, body.when);
    if (answer.status !== 'ambiguous') return { ...answer, slots: answer.slots.map(slotDto) };
    return {
      ...answer,
      options: answer.options.map((option) => ({
        labelAr: option.label.ar,
        labelEn: option.label.en,
        when: option.when,
      })),
    };
  }

  /** The caller's own future appointments. No match never says what was wrong (FR-APT-8). */
  async search(callId: string, body: z.output<typeof searchBody>): Promise<object> {
    const phone = cleanPhone(body.phone);
    return this.write(callId, async ({ sql, now }, call) => {
      requireOpen(call, now);
      if (call.failed_searches >= MAX_FAILED_SEARCHES) throw new ApiError('too_many_searches');

      const withPhone = await findAppointments(
        sql,
        call.clinic_id,
        `a.status = 'booked' AND a.starts_at > $2 AND a.patient_phone = $3`,
        [at(now), phone],
      );
      const found = withPhone.filter((appointment) => nameMatches(body.name, appointment.patientName));
      if (found.length === 0) {
        await sql.query('UPDATE calls SET failed_searches = failed_searches + 1 WHERE id = $1', [callId]);
      } else {
        await rememberAppointments(sql, callId, found.map((appointment) => appointment.id));
      }

      return {
        appointments: found.map((appointment) => ({
          appointmentId: appointment.id,
          slot: appointmentSlotDto(appointment),
        })),
      };
    });
  }

  async handOver(
    callId: string,
    body: z.output<typeof callbackBody>,
  ): Promise<{ created: boolean; body: object }> {
    const name = storable(body.name ?? '').trim();
    const usableName = characters(name) >= 2 && characters(name) <= 80 ? name : null;
    const summary = [...storable(body.summary)].slice(0, CALLBACK_SUMMARY_LIMIT).join('');

    return this.write(callId, async ({ sql, now }, call) => {
      // Allowed after the deadline, but not after the end.
      if (call.ended_at !== null) throw new ApiError('call_ended');
      const before = await findCallback(sql, callId);
      const [callback] = await sql.query<CallbackRow>(
        `INSERT INTO callbacks AS c (clinic_id, call_id, reason, name, phone, summary, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (call_id) DO UPDATE SET
           status  = CASE WHEN excluded.reason = 'emergency' AND c.reason <> 'emergency' THEN 'new' ELSE c.status END,
           reason  = CASE WHEN c.reason = 'emergency' THEN c.reason ELSE excluded.reason END,
           name    = coalesce(excluded.name, c.name),
           phone   = coalesce(excluded.phone, c.phone),
           summary = excluded.summary
         RETURNING *`,
        [call.clinic_id, callId, body.reason, usableName, readPhone(body.phone ?? ''), summary, at(now)],
      );
      const patientId = await knownPatient(sql, call.clinic_id, callback!.name, callback!.phone);
      await sql.query('UPDATE callbacks SET patient_id = $2 WHERE id = $1', [callback!.id, patientId]);
      if (callback!.reason === 'emergency') await supersedePending(sql, callId);
      return { created: !before, body: callbackDto(callback!) };
    });
  }

  async end(callId: string, body: z.output<typeof endBody>): Promise<object> {
    return this.write(callId, async ({ sql, now, unchanged }, call) => {
      if (call.ended_at !== null) return unchanged(await callDetail(sql, call, now));
      const callback = await findCallback(sql, callId);
      const lastConfirmed = (await confirmedProposals(sql, callId)).at(-1);
      const [ended] = await sql.query<CallRow>(
        `UPDATE calls SET ended_at = $2, end_reason = $3, result = $4, summary = $5, transcript = $6
         WHERE id = $1 RETURNING *`,
        [
          callId,
          at(now),
          body.endReason,
          callResult(body.endReason, callback, lastConfirmed?.kind),
          body.summary,
          JSON.stringify(body.transcript),
        ],
      );
      return callDetail(sql, ended!, now);
    });
  }
}

/** Worked out here, so that the AI service cannot claim a booking that is not there (R-6). */
function callResult(endReason: EndReason, callback?: CallbackRow, lastConfirmed?: ProposalKind): string {
  if (callback) return callback.reason === 'emergency' ? 'emergency' : 'handed_over';
  if (lastConfirmed) return { book: 'booked', reschedule: 'rescheduled', cancel: 'cancelled' }[lastConfirmed];
  if (endReason === 'error') return 'failed';
  return endReason === 'completed' ? 'answered' : 'abandoned';
}

/** Appointments this call may move or cancel. */
export async function rememberAppointments(sql: Sql, callId: string, ids: string[]): Promise<void> {
  await sql.query(
    `UPDATE calls SET matched_appointment_ids =
       (SELECT array_agg(DISTINCT matched) FROM unnest(matched_appointment_ids || $2::uuid[]) AS matched)
     WHERE id = $1`,
    [callId, ids],
  );
}
