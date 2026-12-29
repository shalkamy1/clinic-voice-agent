import { clockTime, loadDoctors, type DoctorRecord } from '../booking/calendar';
import type { WorkingRange } from '../booking/rules';
import type { Sql } from '../database';
import { SPECIALTIES } from '../session/seed';

/** The settings answer. With `forCallFrom`, only what a caller may be told: active doctors and holidays from that date. */
export async function readSettings(sql: Sql, clinicId: string, forCallFrom?: string): Promise<object> {
  const [clinic] = await sql.query<Record<'name_ar' | 'name_en' | 'address_ar' | 'address_en' | 'phone', string>>(
    'SELECT name_ar, name_en, address_ar, address_en, phone FROM clinics WHERE id = $1',
    [clinicId],
  );
  const doctors = await loadDoctors(sql, clinicId);
  const active = doctors.filter((doctor) => doctor.active);
  const holidays = await sql.query(
    `SELECT date, name_ar AS "nameAr", name_en AS "nameEn" FROM holidays
     WHERE clinic_id = $1 AND ($2::date IS NULL OR date >= $2) ORDER BY date`,
    [clinicId, forCallFrom ?? null],
  );
  const prices = await sql.query(
    `SELECT name_ar AS "nameAr", name_en AS "nameEn", price_egp AS "priceEgp" FROM prices
     WHERE clinic_id = $1 ORDER BY position`,
    [clinicId],
  );
  const insurers = await sql.query(
    `SELECT name_ar AS "nameAr", name_en AS "nameEn" FROM insurers WHERE clinic_id = $1 ORDER BY position`,
    [clinicId],
  );
  return {
    clinic: {
      nameAr: clinic!.name_ar,
      nameEn: clinic!.name_en,
      addressAr: clinic!.address_ar,
      addressEn: clinic!.address_en,
      phone: clinic!.phone,
    },
    specialties: SPECIALTIES,
    openingHours: openingHours(active.flatMap((doctor) => doctor.hours)).map(rangeDto),
    doctors: (forCallFrom ? active : doctors).map((doctor) => ({
      doctor: doctorDto(doctor),
      hours: doctor.hours.map(rangeDto),
    })),
    holidays,
    prices,
    insurers,
  };
}

/** Joins ranges that touch or overlap on the same weekday. */
export function openingHours(ranges: WorkingRange[]): WorkingRange[] {
  const joined: WorkingRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.weekday - b.weekday || a.start - b.start)) {
    const last = joined.at(-1);
    if (last && last.weekday === range.weekday && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else joined.push({ ...range });
  }
  return joined;
}

export function doctorDto(doctor: DoctorRecord): object {
  return {
    id: doctor.id,
    nameAr: doctor.nameAr,
    nameEn: doctor.nameEn,
    specialty: doctor.specialty,
    appointmentMinutes: doctor.minutes,
    active: doctor.active,
  };
}

function rangeDto(range: WorkingRange): object {
  return { weekday: range.weekday, start: clockTime(range.start), end: clockTime(range.end) };
}
