import { addDays, weekday } from '../time/cairo';
import { insertHours } from '../booking/calendar';
import { endOf, startsOn, type Doctor, type WorkingRange } from '../booking/rules';
import { at, type Sql } from '../database';

/** The made-up clinic every visitor starts with (architecture, section 11). */

export const SPECIALTIES = [
  { code: 'general', nameAr: 'أسنان عام', nameEn: 'General dentistry' },
  { code: 'orthodontics', nameAr: 'تقويم الأسنان', nameEn: 'Orthodontics' },
  { code: 'pediatric', nameAr: 'أسنان الأطفال', nameEn: "Children's dentistry" },
  { code: 'endodontics', nameAr: 'علاج الجذور', nameEn: 'Root canal treatment' },
  { code: 'surgery', nameAr: 'جراحة الفم', nameEn: 'Oral surgery' },
] as const;

export const SEED_CLINIC = {
  nameAr: 'عيادة سنان التجريبية',
  nameEn: 'Senan Demo Dental Clinic',
  addressAr: '12 شارع النموذج، القاهرة',
  addressEn: '12 Example Street, Cairo',
  phone: '01000000000',
};

const on = (weekdays: number[], ...ranges: [number, number][]): WorkingRange[] =>
  weekdays.flatMap((day) => ranges.map(([start, end]) => ({ weekday: day, start: start * 60, end: end * 60 })));

const DOCTORS: Omit<Doctor, 'id' | 'position'>[] = [
  {
    nameAr: 'د. منى السيد',
    nameEn: 'Dr. Mona El-Sayed',
    specialty: 'general',
    minutes: 30,
    hours: on([6, 0, 1, 2, 3, 4], [9, 14], [17, 22]),
  },
  {
    nameAr: 'د. كريم عادل',
    nameEn: 'Dr. Karim Adel',
    specialty: 'orthodontics',
    minutes: 30,
    hours: on([6, 1, 3], [16, 21]),
  },
  {
    nameAr: 'د. سارة نبيل',
    nameEn: 'Dr. Sara Nabil',
    specialty: 'pediatric',
    minutes: 20,
    hours: on([0, 2, 4], [12, 18]),
  },
];

const PRICES: [string, string, number][] = [
  ['كشف', 'Check-up', 300],
  ['تنظيف وتلميع', 'Cleaning and polishing', 600],
  ['حشو عادي', 'Filling', 800],
  ['علاج عصب', 'Root canal', 2000],
  ['خلع عادي', 'Simple extraction', 500],
  ['استشارة تقويم', 'Orthodontic consultation', 400],
];

const INSURERS: [string, string][] = [
  ['تأمين النموذج', 'Example Insurance'],
  ['الرعاية التجريبية', 'Demo Care'],
];

const PATIENTS = [
  'أحمد سمير', 'فاطمة حسن', 'محمود علي', 'نورا إبراهيم', 'يوسف خالد', 'هدى مصطفى',
  'عمر فاروق', 'سلمى طارق', 'حسن عبد الله', 'ليلى أشرف', 'مروان سعيد', 'دينا وائل',
];

/** Only in the past: one who did not come, a family on one number, and perhaps one person twice. */
const PAST_PATIENTS: [name: string, phone: string][] = [
  ['كمال فتحي', '01000000015'],
  ['هالة فؤاد', '01000000013'],
  ['آدم كريم', '01000000013'],
  ['ليان كريم', '01000000013'],
  ['نهى رمزي', '01000000016'],
  ['نهى رمزي السيد', '01000000016'],
];
const POSSIBLE_DUPLICATE = 'نهى رمزي السيد';

const FRIDAY = 5;
const DAYS_WITH_APPOINTMENTS = 4;
const BOOKED_STARTS = [1, 4, 10];

export function seedHoliday(today: string): string {
  const date = addDays(today, 12);
  return weekday(date) === FRIDAY ? addDays(date, 1) : date;
}

export function seedDoctors(ids: string[]): Doctor[] {
  return DOCTORS.map((doctor, index) => ({ ...doctor, id: ids[index]!, position: index + 1 }));
}

export interface SeedAppointment {
  doctor: Doctor;
  start: number;
  name: string;
  phone: string;
}

function seedSlots(doctors: Doctor[], firstDay: string) {
  return Array.from({ length: DAYS_WITH_APPOINTMENTS }, (_, days) => addDays(firstDay, days)).flatMap((date) =>
    doctors.flatMap((doctor) => {
      const starts = startsOn(doctor, date);
      return BOOKED_STARTS.flatMap((number) => starts[number] ?? []);
    }),
  );
}

function regular(index: number): { name: string; phone: string } {
  const patient = index % PATIENTS.length;
  return { name: PATIENTS[patient]!, phone: `010000000${String(patient + 1).padStart(2, '0')}` };
}

export function seedAppointments(doctors: Doctor[], today: string): SeedAppointment[] {
  return seedSlots(doctors, today).map(({ doctor, at: start }, index) => ({ doctor, start, ...regular(index) }));
}

/** The four days before today. The first was missed and nobody has marked the last. */
function seedPast(doctors: Doctor[], today: string): (SeedAppointment & { attendance: 'attended' | 'missed' | null })[] {
  return seedSlots(doctors, addDays(today, -DAYS_WITH_APPOINTMENTS)).map(({ doctor, at: start }, index, { length }) => {
    const past = PAST_PATIENTS[index];
    return {
      doctor,
      start,
      ...(past ? { name: past[0], phone: past[1] } : regular(index - PAST_PATIENTS.length)),
      attendance: index === 0 ? 'missed' : index === length - 1 ? null : 'attended',
    };
  });
}

/** Fills a new clinic copy. Runs in the transaction that made its `clinics` row. */
export async function seedClinic(sql: Sql, clinicId: string, today: string): Promise<void> {
  const rows = await sql.query<{ id: string; position: number }>(
    `INSERT INTO doctors (clinic_id, position, name_ar, name_en, specialty, appointment_minutes)
     SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::int[]) RETURNING id, position`,
    [
      clinicId,
      DOCTORS.map((_, index) => index + 1),
      DOCTORS.map((doctor) => doctor.nameAr),
      DOCTORS.map((doctor) => doctor.nameEn),
      DOCTORS.map((doctor) => doctor.specialty),
      DOCTORS.map((doctor) => doctor.minutes),
    ],
  );
  rows.sort((a, b) => a.position - b.position);
  const doctors = seedDoctors(rows.map((row) => row.id));
  await insertHours(sql, clinicId, doctors);
  await sql.query(`INSERT INTO holidays VALUES ($1, $2, 'إجازة تجريبية', 'Demo holiday')`, [
    clinicId,
    seedHoliday(today),
  ]);
  await sql.query(
    `INSERT INTO prices (clinic_id, position, name_ar, name_en, price_egp)
     SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::int[])`,
    [
      clinicId,
      PRICES.map((_, index) => index + 1),
      PRICES.map(([ar]) => ar),
      PRICES.map(([, en]) => en),
      PRICES.map(([, , price]) => price),
    ],
  );
  await sql.query(
    `INSERT INTO insurers (clinic_id, position, name_ar, name_en)
     SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[])`,
    [clinicId, INSURERS.map((_, index) => index + 1), INSURERS.map(([ar]) => ar), INSURERS.map(([, en]) => en)],
  );
  const appointments = [
    ...seedPast(doctors, today),
    ...seedAppointments(doctors, today).map((appointment) => ({ ...appointment, attendance: null })),
  ];
  const patients = new Map(appointments.map(({ name, phone }) => [name, phone]));
  await sql.query(
    `INSERT INTO patients (clinic_id, source, created_at, name, phone, possible_duplicate)
     SELECT c.id, 'seed', c.created_at, p.name, p.phone, p.name = $4
     FROM clinics c, unnest($2::text[], $3::text[]) AS p (name, phone) WHERE c.id = $1`,
    [clinicId, [...patients.keys()], [...patients.values()], POSSIBLE_DUPLICATE],
  );
  // No two sample patients have the same name.
  await sql.query(
    `INSERT INTO appointments
       (clinic_id, source, patient_id, doctor_id, patient_name, patient_phone, starts_at, ends_at, attendance)
     SELECT $1, 'seed', p.id, a.*
     FROM unnest($2::uuid[], $3::text[], $4::text[], $5::timestamptz[], $6::timestamptz[], $7::text[])
       AS a (doctor, name, phone, starts, ends, attendance)
     JOIN patients p ON p.clinic_id = $1 AND p.name = a.name`,
    [
      clinicId,
      appointments.map((appointment) => appointment.doctor.id),
      appointments.map((appointment) => appointment.name),
      appointments.map((appointment) => appointment.phone),
      appointments.map((appointment) => at(appointment.start)),
      appointments.map((appointment) => at(endOf(appointment.doctor, appointment.start))),
      appointments.map((appointment) => appointment.attendance),
    ],
  );
  // As if it was marked on the day itself, so it is overdue.
  await sql.query(
    `INSERT INTO tasks (clinic_id, patient_id, appointment_id, due_on, created_at)
     SELECT clinic_id, patient_id, id, (starts_at AT TIME ZONE 'Africa/Cairo')::date, ends_at
     FROM appointments WHERE clinic_id = $1 AND attendance = 'missed'`,
    [clinicId],
  );
}
