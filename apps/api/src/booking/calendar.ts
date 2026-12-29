import { ApiError } from '../errors';
import { at, type Sql } from '../database';
import { formatInstant } from '../time/cairo';
import { momentLabel } from '../time/labels';
import {
  alternatives,
  endOf,
  type Booked,
  type Calendar,
  type Doctor,
  type Reason,
  type Start,
  type WorkingRange,
} from './rules';

/** Reads what the rules need. Inside a write, call it after the write got its turn. */
export async function loadCalendar(sql: Sql, clinicId: string, now: number): Promise<Calendar> {
  const doctors = await loadDoctors(sql, clinicId);
  const holidays = await sql.query<{ date: string }>(`SELECT date FROM holidays WHERE clinic_id = $1`, [clinicId]);
  const booked = await sql.query<{ id: string; doctor_id: string; starts_at: number; ends_at: number }>(
    `SELECT id, doctor_id, starts_at, ends_at FROM appointments
     WHERE clinic_id = $1 AND status = 'booked' AND ends_at > $2`,
    [clinicId, at(now)],
  );
  return {
    now,
    doctors: doctors.filter((doctor) => doctor.active),
    holidays: new Set(holidays.map((holiday) => holiday.date)),
    booked: booked.map((row): Booked => ({
      id: row.id,
      doctorId: row.doctor_id,
      start: row.starts_at,
      end: row.ends_at,
    })),
  };
}

export type DoctorRecord = Doctor & { active: boolean };

/** All doctors by position, with their hours by weekday and start. */
export async function loadDoctors(sql: Sql, clinicId: string): Promise<DoctorRecord[]> {
  const doctors = await sql.query<{
    id: string;
    name_ar: string;
    name_en: string;
    specialty: string;
    position: number;
    appointment_minutes: number;
    active: boolean;
  }>(`SELECT * FROM doctors WHERE clinic_id = $1 ORDER BY position`, [clinicId]);
  const hours = await sql.query<{ doctor_id: string; weekday: number; start_time: string; end_time: string }>(
    `SELECT * FROM working_hours WHERE clinic_id = $1 ORDER BY weekday, start_time`,
    [clinicId],
  );
  return doctors.map((row) => ({
    id: row.id,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    specialty: row.specialty,
    position: row.position,
    minutes: row.appointment_minutes,
    active: row.active,
    hours: hours
      .filter((range) => range.doctor_id === row.id)
      .map((range) => ({
        weekday: range.weekday,
        start: minutesOf(range.start_time),
        end: minutesOf(range.end_time),
      })),
  }));
}

/** Adds working hours. The old ones are deleted by the caller when they are replaced. */
export async function insertHours(
  sql: Sql,
  clinicId: string,
  doctors: { id: string; hours: WorkingRange[] }[],
): Promise<void> {
  const rows = doctors.flatMap((doctor) => doctor.hours.map((range) => ({ doctorId: doctor.id, ...range })));
  await sql.query(
    `INSERT INTO working_hours (clinic_id, doctor_id, weekday, start_time, end_time)
     SELECT $1, doctor_id, weekday, time '00:00' + start_minute * interval '1 minute',
            time '00:00' + end_minute * interval '1 minute'
     FROM unnest($2::uuid[], $3::int[], $4::int[], $5::int[]) AS r (doctor_id, weekday, start_minute, end_minute)`,
    [
      clinicId,
      rows.map((row) => row.doctorId),
      rows.map((row) => row.weekday),
      rows.map((row) => row.start),
      rows.map((row) => row.end),
    ],
  );
}

/** 'HH:MM' or 'HH:MM:SS' as minutes after midnight. */
export function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function clockTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** An active doctor, or `not_found`. */
export function activeDoctor(calendar: Calendar, doctorId: string): Doctor {
  const doctor = calendar.doctors.find((candidate) => candidate.id === doctorId);
  if (!doctor) throw new ApiError('not_found');
  return doctor;
}

export function slotDto({ doctor, at: start }: Start): object {
  const label = momentLabel(start);
  return {
    doctorId: doctor.id,
    doctorNameAr: doctor.nameAr,
    doctorNameEn: doctor.nameEn,
    startsAt: formatInstant(start),
    endsAt: formatInstant(endOf(doctor, start)),
    labelAr: label.ar,
    labelEn: label.en,
  };
}

export function slotUnavailable(
  calendar: Calendar,
  doctor: Doctor,
  wanted: number,
  reason: Reason,
  moving?: Booked,
): ApiError {
  return new ApiError('slot_unavailable', {
    reason,
    alternatives: alternatives(calendar, [doctor], wanted, undefined, moving).map(slotDto),
  });
}
