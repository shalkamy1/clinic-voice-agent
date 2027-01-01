import type { Appointment } from '../booking/appointments';
import { findAppointments } from '../booking/appointments';
import { at, type Sql } from '../database';
import { formatInstant } from '../time/cairo';
import { momentLabel } from '../time/labels';

export type EndReason = 'completed' | 'caller_left' | 'silence' | 'time_limit' | 'error';
export type ProposalKind = 'book' | 'reschedule' | 'cancel';
export const CALLBACK_REASONS = [
  'caller_asked',
  'angry',
  'emergency',
  'not_understood',
  'unanswered_question',
  'other',
] as const;
export type CallbackReason = (typeof CALLBACK_REASONS)[number];
export const CALLBACK_STATUSES = ['new', 'called', 'done'] as const;

/** A call with no end is called lost this long after its deadline. */
const LOST_AFTER = 60_000;

/** A call without its transcript, for the list. */
export interface CallHead {
  id: string;
  started_at: number;
  deadline_at: number;
  ended_at: number | null;
  result: string | null;
  summary: string | null;
}

export interface CallRow extends CallHead {
  clinic_id: string;
  transcript: object[];
  failed_searches: number;
  matched_appointment_ids: string[];
}

export interface CallbackRow {
  id: string;
  call_id: string;
  patient_id: string | null;
  reason: CallbackReason;
  name: string | null;
  phone: string | null;
  summary: string;
  status: (typeof CALLBACK_STATUSES)[number];
  created_at: number;
}

export function callState(call: Pick<CallHead, 'ended_at' | 'deadline_at'>, now: number): string {
  if (call.ended_at !== null) return 'ended';
  return now >= call.deadline_at + LOST_AFTER ? 'lost' : 'in_progress';
}

export function callDto(call: CallHead, now: number): object {
  return {
    id: call.id,
    startedAt: formatInstant(call.started_at),
    endedAt: call.ended_at === null ? null : formatInstant(call.ended_at),
    durationSeconds: call.ended_at === null ? null : Math.round((call.ended_at - call.started_at) / 1000),
    state: callState(call, now),
    result: call.result,
    summary: call.summary,
  };
}

export function callbackDto(callback: CallbackRow): object {
  return {
    id: callback.id,
    callId: callback.call_id,
    reason: callback.reason,
    name: callback.name,
    phone: callback.phone,
    summary: callback.summary,
    status: callback.status,
    createdAt: formatInstant(callback.created_at),
  };
}

/** Callback for the staff follow-up page. Never sent to the AI service (Rule C-2). */
export function followUpCallbackDto(callback: CallbackRow): object {
  return { ...callbackDto(callback), patientId: callback.patient_id };
}

export async function findCallback(sql: Sql, callId: string): Promise<CallbackRow | undefined> {
  return (await sql.query<CallbackRow>('SELECT * FROM callbacks WHERE call_id = $1', [callId]))[0];
}

export async function callDetail(sql: Sql, call: CallRow, now: number): Promise<object> {
  const callback = await findCallback(sql, call.id);
  return {
    call: callDto(call, now),
    transcript: call.transcript,
    callback: callback ? callbackDto(callback) : null,
    confirmations: call.ended_at === null ? [] : await confirmations(sql, call),
  };
}

export interface ConfirmedProposal {
  kind: ProposalKind;
  appointment_id: string;
}

/** Oldest first. The caller's turn decides when two were confirmed in the same millisecond. */
export function confirmedProposals(sql: Sql, callId: string): Promise<ConfirmedProposal[]> {
  return sql.query<ConfirmedProposal>(
    `SELECT kind, appointment_id FROM proposals WHERE call_id = $1 AND status = 'confirmed'
     ORDER BY confirmed_at, caller_turn, created_at`,
    [callId],
  );
}

/** The messages for the screen (FR-MSG-1): one for each appointment, from its last confirmed proposal. */
async function confirmations(sql: Sql, call: CallRow): Promise<object[]> {
  const last = new Map<string, ProposalKind>();
  for (const proposal of await confirmedProposals(sql, call.id)) {
    // Deleting first moves the appointment to the end, so the order is that of the last proposals.
    last.delete(proposal.appointment_id);
    last.set(proposal.appointment_id, proposal.kind);
  }
  if (last.size === 0) return [];

  const [clinic] = await sql.query<{ name_ar: string; name_en: string }>(
    'SELECT name_ar, name_en FROM clinics WHERE id = $1',
    [call.clinic_id],
  );
  const appointments = await findAppointments(sql, call.clinic_id, 'a.id = ANY($2)', [[...last.keys()]]);
  const byId = new Map(appointments.map((appointment) => [appointment.id, appointment]));

  return [...last].flatMap(([appointmentId, kind]) => {
    const appointment = byId.get(appointmentId);
    if (!clinic || !appointment) return [];
    // Staff cancelled it after the call booked or moved it.
    if (kind !== 'cancel' && appointment.status === 'cancelled') return [];
    return [{ appointmentId, ...confirmationText(kind, clinic.name_ar, clinic.name_en, appointment) }];
  });
}

function confirmationText(
  kind: ProposalKind,
  clinicAr: string,
  clinicEn: string,
  { doctorNameAr, doctorNameEn, start }: Appointment,
): { textAr: string; textEn: string } {
  const label = momentLabel(start);
  switch (kind) {
    case 'book':
      return {
        textAr: `تم تأكيد حجزك في ${clinicAr} عند ${doctorNameAr} ${label.ar}.`,
        textEn: `Your appointment at ${clinicEn} with ${doctorNameEn} is booked for ${label.en}.`,
      };
    case 'reschedule':
      return {
        textAr: `تم نقل ميعادك في ${clinicAr} عند ${doctorNameAr} إلى ${label.ar}.`,
        textEn: `Your appointment at ${clinicEn} with ${doctorNameEn} was moved to ${label.en}.`,
      };
    case 'cancel':
      return {
        textAr: `تم إلغاء ميعادك في ${clinicAr} عند ${doctorNameAr} ${label.ar}.`,
        textEn: `Your appointment at ${clinicEn} with ${doctorNameEn} on ${label.en} was cancelled.`,
      };
  }
}

/** The call with its live clinic copy, or undefined. */
export async function findLiveCall(sql: Sql, callId: string, now: number): Promise<CallRow | undefined> {
  const rows = await sql.query<CallRow>(
    `SELECT c.* FROM calls c JOIN clinics k ON k.id = c.clinic_id WHERE c.id = $1 AND k.expires_at > $2`,
    [callId, at(now)],
  );
  return rows[0];
}
