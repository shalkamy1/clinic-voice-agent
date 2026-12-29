import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { insertHours, minutesOf } from '../booking/calendar';
import { at, Database, type ClinicWrite } from '../database';
import { ApiError, validationFailed } from '../errors';
import { cleanPhone, label, localDate, personName, phoneInput } from '../validation';
import { readSettings } from './settings';

const localTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Must be a time from 00:00 to 23:59');
const names = { nameAr: label, nameEn: label };

export const specialtyCode = z.enum(['general', 'orthodontics', 'pediatric', 'endodontics', 'surgery']);
export const clinicBody = z.strictObject({ ...names, addressAr: label, addressEn: label, phone: phoneInput });
export const doctorBody = z.strictObject({
  nameAr: personName,
  nameEn: personName,
  specialty: specialtyCode,
  appointmentMinutes: z.int().min(10).max(120).multipleOf(5),
});
export const doctorChanges = doctorBody
  .extend({ active: z.boolean() })
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Send at least one field');
export const hoursBody = z.strictObject({
  hours: z
    .array(z.strictObject({ weekday: z.int().min(0).max(6), start: localTime, end: localTime }))
    .max(28),
});
export const holidaysBody = z.strictObject({
  holidays: z.array(z.strictObject({ date: localDate, ...names })).max(60),
});
export const pricesBody = z.strictObject({
  prices: z.array(z.strictObject({ ...names, priceEgp: z.int().min(0).max(1_000_000) })).max(50),
});
export const insurersBody = z.strictObject({ insurers: z.array(z.strictObject(names)).max(50) });

@Injectable()
export class SettingsService {
  constructor(private readonly db: Database) {}

  read(clinicId: string): Promise<object> {
    return readSettings(this.db, clinicId);
  }

  async setClinic(clinicId: string, body: z.output<typeof clinicBody>): Promise<object> {
    const phone = cleanPhone(body.phone);
    return this.change(clinicId, async ({ sql }) => {
      await sql.query(
        'UPDATE clinics SET name_ar = $2, name_en = $3, address_ar = $4, address_en = $5, phone = $6 WHERE id = $1',
        [clinicId, body.nameAr, body.nameEn, body.addressAr, body.addressEn, phone],
      );
    });
  }

  async addDoctor(clinicId: string, body: z.output<typeof doctorBody>): Promise<object> {
    return this.change(clinicId, async ({ sql }) => {
      await sql.query(
        `INSERT INTO doctors (clinic_id, position, name_ar, name_en, specialty, appointment_minutes)
         SELECT $1, coalesce(max(position), 0) + 1, $2, $3, $4, $5 FROM doctors WHERE clinic_id = $1`,
        [clinicId, body.nameAr, body.nameEn, body.specialty, body.appointmentMinutes],
      );
    });
  }

  async updateDoctor(clinicId: string, doctorId: string, body: z.output<typeof doctorChanges>): Promise<object> {
    return this.change(clinicId, async (write) => {
      await this.requireDoctor(write, clinicId, doctorId);
      if (body.active === false) {
        const future = await write.sql.query(
          `SELECT 1 FROM appointments
           WHERE clinic_id = $1 AND doctor_id = $2 AND status = 'booked' AND starts_at > $3 LIMIT 1`,
          [clinicId, doctorId, at(write.now)],
        );
        if (future.length > 0) throw new ApiError('doctor_has_appointments');
      }
      await write.sql.query(
        `UPDATE doctors SET name_ar = coalesce($3, name_ar), name_en = coalesce($4, name_en),
           specialty = coalesce($5, specialty), appointment_minutes = coalesce($6, appointment_minutes),
           active = coalesce($7, active)
         WHERE clinic_id = $1 AND id = $2`,
        [clinicId, doctorId, body.nameAr, body.nameEn, body.specialty, body.appointmentMinutes, body.active],
      );
    });
  }

  async setHours(clinicId: string, doctorId: string, body: z.output<typeof hoursBody>): Promise<object> {
    const hours = body.hours.map((range) => ({
      weekday: range.weekday,
      start: minutesOf(range.start),
      end: minutesOf(range.end),
    }));
    hours.forEach((range, index) => {
      if (range.end <= range.start) {
        throw validationFailed({ path: `hours.${index}.end`, problem: 'Must be after the start' });
      }
      const overlaps = hours
        .slice(0, index)
        .some((other) => other.weekday === range.weekday && other.start < range.end && range.start < other.end);
      if (overlaps) {
        throw validationFailed({ path: `hours.${index}`, problem: 'Overlaps another range on this weekday' });
      }
    });
    return this.change(clinicId, async (write) => {
      await this.requireDoctor(write, clinicId, doctorId);
      await write.sql.query('DELETE FROM working_hours WHERE clinic_id = $1 AND doctor_id = $2', [clinicId, doctorId]);
      await insertHours(write.sql, clinicId, [{ id: doctorId, hours }]);
    });
  }

  async setHolidays(clinicId: string, { holidays }: z.output<typeof holidaysBody>): Promise<object> {
    const dates = holidays.map((holiday) => holiday.date);
    const repeated = dates.findIndex((date, index) => dates.indexOf(date) !== index);
    if (repeated !== -1) {
      throw validationFailed({ path: `holidays.${repeated}.date`, problem: 'This date is in the list twice' });
    }
    return this.change(clinicId, async ({ sql }) => {
      await sql.query('DELETE FROM holidays WHERE clinic_id = $1', [clinicId]);
      await sql.query(
        `INSERT INTO holidays (clinic_id, date, name_ar, name_en)
         SELECT $1, * FROM unnest($2::date[], $3::text[], $4::text[])`,
        [clinicId, dates, holidays.map((holiday) => holiday.nameAr), holidays.map((holiday) => holiday.nameEn)],
      );
    });
  }

  async setPrices(clinicId: string, { prices }: z.output<typeof pricesBody>): Promise<object> {
    return this.change(clinicId, async ({ sql }) => {
      await sql.query('DELETE FROM prices WHERE clinic_id = $1', [clinicId]);
      await sql.query(
        `INSERT INTO prices (clinic_id, name_ar, name_en, price_egp, position)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::int[]) WITH ORDINALITY`,
        [
          clinicId,
          prices.map((price) => price.nameAr),
          prices.map((price) => price.nameEn),
          prices.map((price) => price.priceEgp),
        ],
      );
    });
  }

  async setInsurers(clinicId: string, { insurers }: z.output<typeof insurersBody>): Promise<object> {
    return this.change(clinicId, async ({ sql }) => {
      await sql.query('DELETE FROM insurers WHERE clinic_id = $1', [clinicId]);
      await sql.query(
        `INSERT INTO insurers (clinic_id, name_ar, name_en, position)
         SELECT $1, * FROM unnest($2::text[], $3::text[]) WITH ORDINALITY`,
        [clinicId, insurers.map((insurer) => insurer.nameAr), insurers.map((insurer) => insurer.nameEn)],
      );
    });
  }

  /** Every change answers with all settings, read in the same transaction. */
  private change(clinicId: string, work: (write: ClinicWrite) => Promise<void>): Promise<object> {
    return this.db.writeClinic(clinicId, 'session_expired', async (write) => {
      await work(write);
      return readSettings(write.sql, clinicId);
    });
  }

  private async requireDoctor({ sql }: ClinicWrite, clinicId: string, doctorId: string): Promise<void> {
    const found = await sql.query('SELECT 1 FROM doctors WHERE clinic_id = $1 AND id = $2', [clinicId, doctorId]);
    if (found.length === 0) throw new ApiError('not_found');
  }
}
