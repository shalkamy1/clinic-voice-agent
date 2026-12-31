import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  callAppointmentDto,
  asBooked,
  findAppointment,
  insertAppointment,
  markCancelled,
  moveAppointment,
  type Appointment,
} from '../booking/appointments';
import { activeDoctor, loadCalendar, slotUnavailable } from '../booking/calendar';
import { reasonFor, type Doctor } from '../booking/rules';
import { findCallback, type CallRow, type ProposalKind } from '../calls/calls';
import { at, isOverlap, type ClinicWrite, type Sql } from '../database';
import { ApiError } from '../errors';
import { formatInstant } from '../time/cairo';
import { momentLabel } from '../time/labels';
import { cleanPhone, id, instant, parse, personName, phoneInput, text } from '../validation';
import { CallsService, rememberAppointments, requireOpen, supersedePending } from './calls.service';

const LIFETIME = 5 * 60 * 1000;

// The database column is a 4-byte integer.
const callerTurn = z.int().min(1).max(2_147_483_647);
const proposalBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('book'),
    callerTurn,
    doctorId: id,
    startsAt: instant,
    patientName: personName,
    patientPhone: phoneInput,
  }),
  z.strictObject({
    kind: z.literal('reschedule'),
    callerTurn,
    appointmentId: id,
    doctorId: id,
    startsAt: instant,
  }),
  z.strictObject({ kind: z.literal('cancel'), callerTurn, appointmentId: id }),
]);
type ProposalBody = z.output<typeof proposalBody>;
export const confirmBody = z.strictObject({ callerTurn, callerSaid: text(1, 500) });

interface ProposalRow {
  id: string;
  kind: ProposalKind;
  status: 'pending' | 'confirmed' | 'superseded' | 'failed';
  caller_turn: number;
  doctor_id: string | null;
  starts_at: number | null;
  patient_name: string | null;
  patient_phone: string | null;
  appointment_id: string | null;
  from_doctor_id: string | null;
  from_starts_at: number | null;
  expires_at: number;
}

/** What a proposal saves and reads back. */
interface Draft {
  doctor?: Doctor;
  start?: number;
  patient?: { name: string; phone: string };
  from?: Appointment;
  readBack: { ar: string; en: string };
}

/** Propose, then confirm (architecture, section 7). The only way for the AI service to book. */
@Injectable()
export class ProposalsService {
  constructor(private readonly calls: CallsService) {}

  /**
   * `input` is checked here and not in a pipe: the older proposal has to be closed even when the new
   * one is refused, so that an old time can never be confirmed by mistake.
   */
  async propose(callId: string, input: unknown): Promise<object> {
    await this.calls.write(callId, async (write, call) => {
      await this.requireBookable(write, call);
      if (!(await supersedePending(write.sql, callId))) write.unchanged(undefined);
    });

    const body = parse(proposalBody, input);
    return this.calls.write(callId, async (write, call) => {
      const { sql, now } = write;
      await this.requireBookable(write, call);
      const draft = await this.draft(write, call, body);
      await supersedePending(sql, callId);
      const [saved] = await sql.query<{ id: string }>(
        `INSERT INTO proposals (clinic_id, call_id, kind, caller_turn, doctor_id, starts_at, patient_name, patient_phone,
                                appointment_id, from_doctor_id, from_starts_at, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          call.clinic_id,
          callId,
          body.kind,
          body.callerTurn,
          draft.doctor?.id,
          draft.start === undefined ? null : at(draft.start),
          draft.patient?.name,
          draft.patient?.phone,
          draft.from?.id,
          draft.from?.doctorId,
          draft.from && at(draft.from.start),
          at(now),
          at(now + LIFETIME),
        ],
      );
      return {
        proposalId: saved!.id,
        kind: body.kind,
        readBackAr: draft.readBack.ar,
        readBackEn: draft.readBack.en,
        expiresAt: formatInstant(now + LIFETIME),
      };
    });
  }

  private async draft({ sql, now }: ClinicWrite, call: CallRow, body: ProposalBody): Promise<Draft> {
    const calendar = await loadCalendar(sql, call.clinic_id, now);

    if (body.kind === 'book') {
      const patient = { name: body.patientName, phone: cleanPhone(body.patientPhone) };
      const doctor = activeDoctor(calendar, body.doctorId);
      const reason = reasonFor(calendar, doctor, body.startsAt);
      if (reason) throw slotUnavailable(calendar, doctor, body.startsAt, reason);
      const label = momentLabel(body.startsAt);
      const digits = [...patient.phone].join(' ');
      return {
        doctor,
        start: body.startsAt,
        patient,
        readBack: {
          ar: `هحجز لحضرتك عند ${doctor.nameAr} ${label.ar}، باسم ${patient.name}، ورقم الموبايل ${digits}. أأكد الحجز؟`,
          en: `I will book you with ${doctor.nameEn} on ${label.en}, for ${patient.name}, mobile number ${digits}. Shall I confirm?`,
        },
      };
    }

    // Only an appointment this call found or booked. Any other looks as if it did not exist.
    const from = call.matched_appointment_ids.includes(body.appointmentId)
      ? await findAppointment(sql, call.clinic_id, body.appointmentId)
      : undefined;
    if (!from) throw new ApiError('not_found');
    if (from.status === 'cancelled') throw new ApiError('appointment_cancelled');
    if (from.start <= now) throw new ApiError('appointment_in_past');
    const oldLabel = momentLabel(from.start);

    if (body.kind === 'cancel') {
      return {
        from,
        readBack: {
          ar: `هلغي ميعاد حضرتك عند ${from.doctorNameAr} ${oldLabel.ar}. أأكد الإلغاء؟`,
          en: `I will cancel your appointment with ${from.doctorNameEn} on ${oldLabel.en}. Shall I confirm?`,
        },
      };
    }

    const doctor = activeDoctor(calendar, body.doctorId);
    if (doctor.id === from.doctorId && body.startsAt === from.start) throw new ApiError('same_slot');
    const reason = reasonFor(calendar, doctor, body.startsAt, from.id);
    if (reason) throw slotUnavailable(calendar, doctor, body.startsAt, reason, asBooked(from));
    const label = momentLabel(body.startsAt);
    return {
      doctor,
      start: body.startsAt,
      from,
      readBack: {
        ar: `هنقل ميعاد حضرتك من ${oldLabel.ar} إلى ${label.ar} عند ${doctor.nameAr}. أأكد التغيير؟`,
        en: `I will move your appointment from ${oldLabel.en} to ${label.en} with ${doctor.nameEn}. Shall I confirm?`,
      },
    };
  }

  async confirm(callId: string, proposalId: string, body: z.output<typeof confirmBody>): Promise<object> {
    let result: object | ApiError;
    try {
      result = await this.calls.write(callId, (write, call) => this.confirmIn(write, call, proposalId, body));
    } catch (error) {
      if (!isOverlap(error)) throw error;
      // The database refused the overlap and ended that transaction, so this needs a new one.
      result = await this.calls.write(callId, async (write, call) => {
        const proposal = await findProposal(write.sql, callId, proposalId);
        return this.fail(write, call, proposal!);
      });
    }
    if (result instanceof ApiError) throw result;
    return result;
  }

  /** In the order of the contract. An error that is returned, not thrown, keeps what was written. */
  private async confirmIn(
    write: ClinicWrite,
    call: CallRow,
    proposalId: string,
    body: z.output<typeof confirmBody>,
  ): Promise<object | ApiError> {
    const { sql, now, unchanged } = write;
    const proposal = await findProposal(sql, call.id, proposalId);
    if (!proposal) throw new ApiError('not_found');

    // 1. A repeated confirm works even after the call has ended, and writes nothing.
    if (proposal.status === 'confirmed') {
      const appointment = await findAppointment(sql, call.clinic_id, proposal.appointment_id!);
      return unchanged(confirmedDto(proposal.kind, appointment!));
    }
    // 2 and 3.
    await this.requireBookable(write, call);
    if (proposal.status === 'superseded') throw new ApiError('proposal_closed');
    if (proposal.status === 'failed') throw await this.unavailable(write, call, proposal);
    // 4.
    if (now >= proposal.expires_at) throw new ApiError('proposal_expired');
    if (body.callerTurn <= proposal.caller_turn) throw new ApiError('confirm_needs_new_turn');

    // 5. The appointment is still the one that was read back.
    let from: Appointment | undefined;
    if (proposal.kind !== 'book') {
      from = await findAppointment(sql, call.clinic_id, proposal.appointment_id!);
      if (
        from?.status !== 'booked' ||
        from.doctorId !== proposal.from_doctor_id ||
        from.start !== proposal.from_starts_at
      ) {
        throw new ApiError('appointment_changed');
      }
      if (from.start <= now) throw new ApiError('appointment_in_past');
    }

    // 6 and 7.
    let appointmentId: string;
    if (proposal.kind === 'cancel') {
      appointmentId = from!.id;
      await markCancelled(sql, call.clinic_id, appointmentId);
    } else {
      const calendar = await loadCalendar(sql, call.clinic_id, now);
      const doctor = activeDoctor(calendar, proposal.doctor_id!);
      const start = proposal.starts_at!;
      if (reasonFor(calendar, doctor, start, from?.id)) return this.fail(write, call, proposal);
      if (from) {
        appointmentId = from.id;
        await moveAppointment(sql, call.clinic_id, appointmentId, doctor, start);
      } else {
        const patient = { name: proposal.patient_name!, phone: proposal.patient_phone! };
        appointmentId = (await insertAppointment(sql, call.clinic_id, doctor, start, patient, 'ai', now)).id;
        await rememberAppointments(sql, call.id, [appointmentId]);
      }
    }
    await sql.query(
      `UPDATE proposals SET status = 'confirmed', appointment_id = $2, caller_said = $3, confirmed_at = $4 WHERE id = $1`,
      [proposal.id, appointmentId, body.callerSaid, at(now)],
    );
    return confirmedDto(proposal.kind, (await findAppointment(sql, call.clinic_id, appointmentId))!);
  }

  private async fail(write: ClinicWrite, call: CallRow, proposal: ProposalRow): Promise<ApiError> {
    await write.sql.query(`UPDATE proposals SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [proposal.id]);
    return this.unavailable(write, call, proposal);
  }

  /** Alternatives as they are now. The reason is `taken` if the time has become free again. */
  private async unavailable({ sql, now }: ClinicWrite, call: CallRow, proposal: ProposalRow): Promise<ApiError> {
    const calendar = await loadCalendar(sql, call.clinic_id, now);
    const doctor = activeDoctor(calendar, proposal.doctor_id!);
    const moving = proposal.kind === 'reschedule' ? calendar.booked.find((b) => b.id === proposal.appointment_id) : undefined;
    const reason = reasonFor(calendar, doctor, proposal.starts_at!, moving?.id) ?? 'taken';
    return slotUnavailable(calendar, doctor, proposal.starts_at!, reason, moving);
  }

  private async requireBookable({ sql, now }: ClinicWrite, call: CallRow): Promise<void> {
    requireOpen(call, now);
    if ((await findCallback(sql, call.id))?.reason === 'emergency') throw new ApiError('emergency_call');
  }
}

async function findProposal(sql: Sql, callId: string, proposalId: string): Promise<ProposalRow | undefined> {
  const rows = await sql.query<ProposalRow>('SELECT * FROM proposals WHERE call_id = $1 AND id = $2', [
    callId,
    proposalId,
  ]);
  return rows[0];
}

function confirmedDto(kind: ProposalKind, appointment: Appointment): object {
  const label = momentLabel(appointment.start);
  return { kind, appointment: callAppointmentDto(appointment), labelAr: label.ar, labelEn: label.en };
}
