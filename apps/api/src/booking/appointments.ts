import type { Sql } from '../database';
import { at } from '../database';
import { formatInstant } from '../time/cairo';
import { momentLabel } from '../time/labels';
import { patientFor, type PatientDetails } from './patients';
import { endOf, type Booked, type Doctor } from './rules';

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  doctorNameAr: string;
  doctorNameEn: string;
  patientName: string;
  patientPhone: string;
  start: number;
  end: number;
  status: 'booked' | 'cancelled';
  /** Null until somebody marks it */
  attendance: 'attended' | 'missed' | null;
  source: 'ai' | 'dashboard' | 'seed';
}

interface AppointmentRow {
  id: string;
  patient_id: string;
  doctor_id: string;
  doctor_name_ar: string;
  doctor_name_en: string;
  patient_name: string;
  patient_phone: string;
  starts_at: number;
  ends_at: number;
  status: Appointment['status'];
  attendance: Appointment['attendance'];
  source: Appointment['source'];
}

/** `where` is SQL written in this code base, never input. $1 is the clinic. */
export async function findAppointments(
  sql: Sql,
  clinicId: string,
  where: string,
  values: unknown[],
): Promise<Appointment[]> {
  const rows = await sql.query<AppointmentRow>(
    `SELECT a.*, d.name_ar AS doctor_name_ar, d.name_en AS doctor_name_en
     FROM appointments a JOIN doctors d ON d.clinic_id = a.clinic_id AND d.id = a.doctor_id
     WHERE a.clinic_id = $1 AND (${where})
     ORDER BY a.starts_at, d.position`,
    [clinicId, ...values],
  );
  return rows.map((row) => ({
    id: row.id,
    patientId: row.patient_id,
    doctorId: row.doctor_id,
    doctorNameAr: row.doctor_name_ar,
    doctorNameEn: row.doctor_name_en,
    patientName: row.patient_name,
    patientPhone: row.patient_phone,
    start: row.starts_at,
    end: row.ends_at,
    status: row.status,
    attendance: row.attendance,
    source: row.source,
  }));
}

export async function findAppointment(sql: Sql, clinicId: string, id: string): Promise<Appointment | undefined> {
  return (await findAppointments(sql, clinicId, 'a.id = $2', [id]))[0];
}

/** Saves the appointment. Without an ID the patient is found by name and number, or added. */
export async function insertAppointment(
  sql: Sql,
  clinicId: string,
  doctor: Doctor,
  start: number,
  patient: PatientDetails & { id?: string },
  source: Appointment['source'],
  now: number,
): Promise<Appointment> {
  const patientId = patient.id ?? (await patientFor(sql, clinicId, patient, source, now));
  const [row] = await sql.query<{ id: string }>(
    `INSERT INTO appointments (clinic_id, doctor_id, patient_name, patient_phone, starts_at, ends_at, source, patient_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [clinicId, doctor.id, patient.name, patient.phone, at(start), at(endOf(doctor, start)), source, patientId],
  );
  return (await findAppointment(sql, clinicId, row!.id))!;
}

/** Keeps the ID and works out the end again. */
export async function moveAppointment(sql: Sql, clinicId: string, id: string, doctor: Doctor, start: number) {
  await sql.query(
    `UPDATE appointments SET doctor_id = $3, starts_at = $4, ends_at = $5 WHERE clinic_id = $1 AND id = $2`,
    [clinicId, id, doctor.id, at(start), at(endOf(doctor, start))],
  );
}

export async function markCancelled(sql: Sql, clinicId: string, id: string): Promise<void> {
  await sql.query(`UPDATE appointments SET status = 'cancelled' WHERE clinic_id = $1 AND id = $2`, [clinicId, id]);
}

export function asBooked(appointment: Appointment): Booked {
  return {
    id: appointment.id,
    doctorId: appointment.doctorId,
    start: appointment.start,
    end: appointment.end,
  };
}

/** A saved appointment as a slot. Its own end is used, because the doctor's length may have changed. */
export function appointmentSlotDto(appointment: Appointment): object {
  const label = momentLabel(appointment.start);
  return {
    doctorId: appointment.doctorId,
    doctorNameAr: appointment.doctorNameAr,
    doctorNameEn: appointment.doctorNameEn,
    startsAt: formatInstant(appointment.start),
    endsAt: formatInstant(appointment.end),
    labelAr: label.ar,
    labelEn: label.en,
  };
}

/** For the dashboard. */
export function appointmentDto(appointment: Appointment): object {
  return {
    ...callAppointmentDto(appointment),
    patientId: appointment.patientId,
    attendance: appointment.attendance,
  };
}

/** For the AI service, which must not learn that the patient has a record, or who came (rule C-2). */
export function callAppointmentDto(appointment: Appointment): object {
  return {
    id: appointment.id,
    doctorId: appointment.doctorId,
    doctorNameAr: appointment.doctorNameAr,
    doctorNameEn: appointment.doctorNameEn,
    patientName: appointment.patientName,
    patientPhone: appointment.patientPhone,
    startsAt: formatInstant(appointment.start),
    endsAt: formatInstant(appointment.end),
    status: appointment.status,
    source: appointment.source,
  };
}
