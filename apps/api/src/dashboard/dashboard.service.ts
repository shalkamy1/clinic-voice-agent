import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  appointmentDto,
  asBooked,
  findAppointment,
  findAppointments,
  insertAppointment,
  markCancelled,
  moveAppointment,
  type Appointment,
} from '../booking/appointments';
import {
  activeDoctor,
  clockTime,
  loadCalendar,
  loadDoctors,
  slotDto,
  slotUnavailable,
} from '../booking/calendar';
import { patientAfterChange, requirePatient, type PatientDetails } from '../booking/patients';
import { freeStartsOn, rangesOn, reasonFor, WHOLE_DAY, windowReason } from '../booking/rules';
import {
  callbackDto,
  callDetail,
  callDto,
  CALLBACK_STATUSES,
  type CallbackRow,
  type CallHead,
  type CallRow,
} from '../calls/calls';
import { Clock } from '../clock';
import { at, Database, isOverlap, type Sql } from '../database';
import { ApiError } from '../errors';
import { addMissedTask, removeMissedTask } from '../follow-up/tasks';
import { doctorDto } from '../settings/settings';
import { addDays, cairoDate, fromWall } from '../time/cairo';
import { cleanPhone, id, instant, personName, phoneInput } from '../validation';

export const newAppointment = z.strictObject({
  doctorId: id,
  startsAt: instant,
  patientName: personName,
  patientPhone: phoneInput,
});
export const newPatientAppointment = newAppointment.pick({ doctorId: true, startsAt: true });
export const appointmentChanges = newAppointment
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Send at least one field');
export const attendanceMark = z.strictObject({ attendance: z.enum(['attended', 'missed']).nullable() });
export const callbackChange = z.strictObject({ status: z.enum(CALLBACK_STATUSES) });

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async updates(clinicId: string): Promise<object> {
    const [clinic] = await this.db.query<{ revision: number }>('SELECT revision FROM clinics WHERE id = $1', [
      clinicId,
    ]);
    if (!clinic) throw new ApiError('session_expired');
    const fresh = await this.db.query<{ id: string; reason: string }>(
      `SELECT id, reason FROM callbacks WHERE clinic_id = $1 AND status = 'new' ORDER BY created_at DESC, id`,
      [clinicId],
    );
    return {
      revision: clinic.revision,
      newCallbacks: fresh.length,
      openEmergencies: fresh.filter((callback) => callback.reason === 'emergency').map((callback) => callback.id),
    };
  }

  async schedule(clinicId: string, date: string): Promise<object> {
    const doctors = await loadDoctors(this.db, clinicId);
    const [holiday] = await this.db.query(
      `SELECT date, name_ar AS "nameAr", name_en AS "nameEn" FROM holidays WHERE clinic_id = $1 AND date = $2`,
      [clinicId, date],
    );
    const appointments = await findAppointments(
      this.db,
      clinicId,
      `a.status = 'booked' AND a.starts_at >= $2 AND a.starts_at < $3`,
      [at(fromWall(date, 0)), at(fromWall(addDays(date, 1), 0))],
    );
    return {
      date,
      holiday: holiday ?? null,
      doctors: doctors
        .map((doctor) => ({
          doctor,
          appointments: appointments.filter((appointment) => appointment.doctorId === doctor.id),
        }))
        .filter((row) => row.doctor.active || row.appointments.length > 0)
        .map((row) => ({
          doctor: doctorDto(row.doctor),
          hours: holiday
            ? []
            : rangesOn(row.doctor, date).map(({ start, end }) => ({ start: clockTime(start), end: clockTime(end) })),
          appointments: row.appointments.map(appointmentDto),
        })),
    };
  }

  async freeTimes(clinicId: string, doctorId: string, date: string, ignoreId?: string): Promise<object> {
    const calendar = await loadCalendar(this.db, clinicId, this.clock.now());
    const doctor = activeDoctor(calendar, doctorId);
    const slots = freeStartsOn(calendar, doctor, date, ignoreId).map(slotDto);
    return { slots, reason: slots.length > 0 ? null : windowReason(calendar, doctor, date, WHOLE_DAY) };
  }

  async addAppointment(clinicId: string, body: z.output<typeof newAppointment>): Promise<object> {
    const patient = { name: body.patientName, phone: cleanPhone(body.patientPhone) };
    return this.book(clinicId, body, () => Promise.resolve(patient));
  }

  async bookForPatient(
    clinicId: string,
    patientId: string,
    body: z.output<typeof newPatientAppointment>,
  ): Promise<object> {
    return this.book(clinicId, body, (sql) => requirePatient(sql, clinicId, patientId));
  }

  private async book(
    clinicId: string,
    body: z.output<typeof newPatientAppointment>,
    findPatient: (sql: Sql) => Promise<PatientDetails & { id?: string }>,
  ): Promise<object> {
    return this.orTaken(clinicId, body.doctorId, body.startsAt, () =>
      this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
        const patient = await findPatient(sql);
        const calendar = await loadCalendar(sql, clinicId, now);
        const doctor = activeDoctor(calendar, body.doctorId);
        const reason = reasonFor(calendar, doctor, body.startsAt);
        if (reason) throw slotUnavailable(calendar, doctor, body.startsAt, reason);
        return appointmentDto(await insertAppointment(sql, clinicId, doctor, body.startsAt, patient, 'dashboard', now));
      }),
    );
  }

  async updateAppointment(
    clinicId: string,
    appointmentId: string,
    body: z.output<typeof appointmentChanges>,
  ): Promise<object> {
    const phone = body.patientPhone === undefined ? undefined : cleanPhone(body.patientPhone);
    const before = await findAppointment(this.db, clinicId, appointmentId);
    if (!before) throw new ApiError('not_found');
    const wanted = (appointment: Appointment): { doctorId: string; start: number } => ({
      doctorId: body.doctorId ?? appointment.doctorId,
      start: body.startsAt ?? appointment.start,
    });

    return this.orTaken(clinicId, wanted(before).doctorId, wanted(before).start, () =>
      this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
        const appointment = await findAppointment(sql, clinicId, appointmentId);
        if (!appointment) throw new ApiError('not_found');
        if (appointment.status === 'cancelled') throw new ApiError('appointment_cancelled');

        const { doctorId, start } = wanted(appointment);
        if (doctorId !== appointment.doctorId || start !== appointment.start) {
          if (appointment.start <= now) throw new ApiError('appointment_in_past');
          const calendar = await loadCalendar(sql, clinicId, now);
          const doctor = activeDoctor(calendar, doctorId);
          const reason = reasonFor(calendar, doctor, start, appointmentId);
          if (reason) throw slotUnavailable(calendar, doctor, start, reason, asBooked(appointment));
          await moveAppointment(sql, clinicId, appointmentId, doctor, start);
        }
        const name = body.patientName ?? appointment.patientName;
        const number = phone ?? appointment.patientPhone;
        if (name !== appointment.patientName || number !== appointment.patientPhone) {
          const patientId = await patientAfterChange(sql, clinicId, appointmentId, { name, phone: number }, now);
          await sql.query(
            `UPDATE appointments SET patient_name = $3, patient_phone = $4, patient_id = $5
             WHERE clinic_id = $1 AND id = $2`,
            [clinicId, appointmentId, name, number, patientId],
          );
          await sql.query('UPDATE tasks SET patient_id = $3 WHERE clinic_id = $1 AND appointment_id = $2', [
            clinicId,
            appointmentId,
            patientId,
          ]);
        }
        return appointmentDto((await findAppointment(sql, clinicId, appointmentId))!);
      }),
    );
  }

  async cancelAppointment(clinicId: string, appointmentId: string): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now, unchanged }) => {
      const appointment = await findAppointment(sql, clinicId, appointmentId);
      if (!appointment) throw new ApiError('not_found');
      if (appointment.status === 'cancelled') return unchanged(appointmentDto(appointment));
      if (appointment.start <= now) throw new ApiError('appointment_in_past');
      await markCancelled(sql, clinicId, appointmentId);
      return appointmentDto({ ...appointment, status: 'cancelled' });
    });
  }

  /** Missed makes a task to call the patient today, and any other mark takes it away again. */
  async setAttendance(
    clinicId: string,
    appointmentId: string,
    { attendance }: z.output<typeof attendanceMark>,
  ): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now, unchanged }) => {
      const appointment = await findAppointment(sql, clinicId, appointmentId);
      if (!appointment) throw new ApiError('not_found');
      if (appointment.status === 'cancelled') throw new ApiError('appointment_cancelled');
      if (appointment.start > now) throw new ApiError('appointment_not_started');
      if (appointment.attendance === attendance) return unchanged(appointmentDto(appointment));
      await sql.query('UPDATE appointments SET attendance = $3 WHERE clinic_id = $1 AND id = $2', [
        clinicId,
        appointmentId,
        attendance,
      ]);
      if (attendance === 'missed') await addMissedTask(sql, clinicId, appointment, cairoDate(now), now);
      else await removeMissedTask(sql, clinicId, appointmentId);
      return appointmentDto({ ...appointment, attendance });
    });
  }

  async calls(clinicId: string): Promise<object> {
    const calls = await this.db.query<CallHead>(
      `SELECT id, started_at, deadline_at, ended_at, result, summary FROM calls
       WHERE clinic_id = $1 ORDER BY started_at DESC, id LIMIT 100`,
      [clinicId],
    );
    const now = this.clock.now();
    return { calls: calls.map((call) => callDto(call, now)) };
  }

  async call(clinicId: string, callId: string): Promise<object> {
    const [call] = await this.db.query<CallRow>('SELECT * FROM calls WHERE clinic_id = $1 AND id = $2', [
      clinicId,
      callId,
    ]);
    if (!call) throw new ApiError('not_found');
    return callDetail(this.db, call, this.clock.now());
  }

  async callbacks(clinicId: string): Promise<object> {
    const callbacks = await this.db.query<CallbackRow>(
      `SELECT * FROM callbacks WHERE clinic_id = $1
       ORDER BY CASE WHEN reason = 'emergency' AND status <> 'done' THEN 0
                     WHEN status = 'new' THEN 1 WHEN status = 'called' THEN 2 ELSE 3 END,
                created_at DESC, id`,
      [clinicId],
    );
    return { callbacks: callbacks.map(callbackDto) };
  }

  async setCallbackStatus(
    clinicId: string,
    callbackId: string,
    { status }: z.output<typeof callbackChange>,
  ): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql }) => {
      const [callback] = await sql.query<CallbackRow>(
        'UPDATE callbacks SET status = $3 WHERE clinic_id = $1 AND id = $2 RETURNING *',
        [clinicId, callbackId, status],
      );
      if (!callback) throw new ApiError('not_found');
      return callbackDto(callback);
    });
  }

  async stats(clinicId: string): Promise<object> {
    const [totals] = await this.db.query<{ calls: number; bookings: number }>(
      `SELECT (SELECT count(*) FROM calls WHERE clinic_id = $1) AS calls,
              (SELECT count(*) FROM proposals
               WHERE clinic_id = $1 AND kind = 'book' AND status = 'confirmed') AS bookings`,
      [clinicId],
    );
    const handoverReasons = await this.db.query<{ reason: string; count: number }>(
      `SELECT reason, count(*) AS count FROM callbacks WHERE clinic_id = $1
       GROUP BY reason ORDER BY count(*) DESC, reason`,
      [clinicId],
    );
    const [attendance] = await this.db.query(
      `SELECT count(*) FILTER (WHERE attendance = 'attended') AS attended,
              count(*) FILTER (WHERE attendance = 'missed') AS missed,
              count(*) FILTER (WHERE attendance IS NULL) AS "notMarked"
       FROM appointments WHERE clinic_id = $1 AND status = 'booked' AND starts_at <= $2`,
      [clinicId, at(this.clock.now())],
    );
    return {
      calls: totals!.calls,
      bookings: totals!.bookings,
      handovers: handoverReasons.reduce((sum, row) => sum + row.count, 0),
      handoverReasons,
      attendance,
    };
  }

  /**
   * The database has the last word on overlaps. Its refusal ends the transaction, so the
   * alternatives are read afterwards.
   */
  private async orTaken<T>(clinicId: string, doctorId: string, start: number, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!isOverlap(error)) throw error;
      const calendar = await loadCalendar(this.db, clinicId, this.clock.now());
      throw slotUnavailable(calendar, activeDoctor(calendar, doctorId), start, 'taken');
    }
  }
}
