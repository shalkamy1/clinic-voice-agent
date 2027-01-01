import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { errorCode, TestApi, type Body, type Visitor } from './support/api';

/** docs/CRM_REQUIREMENTS.md, section 4.1: every appointment belongs to one patient. */

const PHONE = '01112345678';
const time = (hour: string): string => `2026-12-29T${hour}:00+02:00`;

interface Patient {
  id: string;
  name: string;
  phone: string;
  source: string;
  possible_duplicate: boolean;
}

let api: TestApi;
let visitor: Visitor;
let mona: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
});

/** The patients on one number, oldest first. */
async function patients(phone = PHONE, clinicId = visitor.clinicId): Promise<Patient[]> {
  const { rows } = await api.db.query<Patient>(
    `SELECT id, name, phone, source, possible_duplicate FROM patients
     WHERE clinic_id = $1 AND phone = $2 ORDER BY created_at, id`,
    [clinicId, phone],
  );
  return rows;
}

async function patientOf(appointmentId: string): Promise<string> {
  const { rows } = await api.db.query<{ patient_id: string }>('SELECT patient_id FROM appointments WHERE id = $1', [
    appointmentId,
  ]);
  return rows[0]!.patient_id;
}

/** Books on the dashboard a second later than the one before, and gives the appointment. */
async function booked(hour: string, name: string, phone = PHONE): Promise<Body> {
  api.clock.forward(1);
  const { status, body } = await visitor.book(mona, time(hour), name, phone);
  if (status !== 201) throw new Error(`Not booked: ${JSON.stringify(body)}`);
  return body;
}

describe('a booking', () => {
  it('on the dashboard makes the patient', async () => {
    const appointment = await booked('18:00', 'منى أحمد');
    const [patient, ...others] = await patients();
    expect(patient).toMatchObject({ name: 'منى أحمد', source: 'dashboard', possible_duplicate: false });
    expect(others).toEqual([]);
    expect(await patientOf(appointment.id)).toBe(patient!.id);
  });

  it('in a call makes the patient', async () => {
    const call = await visitor.startCall();
    const appointment = await call.booked(mona, time('18:00'), { patientName: 'منى أحمد', patientPhone: PHONE });
    const [patient] = await patients();
    expect(patient).toMatchObject({ name: 'منى أحمد', source: 'ai' });
    expect(await patientOf(appointment.id)).toBe(patient!.id);
  });

  it('that is only proposed in a call makes no patient', async () => {
    const call = await visitor.startCall();
    await call.proposeBooking(mona, time('18:00'), { patientName: 'منى أحمد', patientPhone: PHONE });
    expect(await patients()).toEqual([]);
  });

  it('that is refused leaves no patient behind', async () => {
    await booked('18:00', 'هدى سالم', '01055555555');
    expect(errorCode(await visitor.book(mona, time('18:00'), 'منى أحمد', PHONE))).toBe('slot_unavailable');
    expect(await patients()).toEqual([]);
  });

  it('with the same full name, spelled another way, joins the same patient', async () => {
    const first = await booked('18:00', 'فاطمة أحمد');
    const second = await booked('19:00', 'فاطمه  احمد');
    expect(await patients()).toHaveLength(1);
    expect(await patientOf(second.id)).toBe(await patientOf(first.id));
  });

  it('keeps two children on one number apart (CT-3)', async () => {
    const omar = await booked('18:00', 'عمر خالد');
    const salma = await booked('18:30', 'سلمى خالد');
    const omarAgain = await booked('19:00', 'عمر خالد');
    const saved = await patients();
    expect(saved.map((patient) => [patient.name, patient.possible_duplicate])).toEqual([
      ['عمر خالد', false],
      ['سلمى خالد', false],
    ]);
    expect(await patientOf(omar.id)).toBe(saved[0]!.id);
    expect(await patientOf(omarAgain.id)).toBe(saved[0]!.id);
    expect(await patientOf(salma.id)).toBe(saved[1]!.id);
  });

  it.each([
    ['منى أحمد', 'منى'],
    ['منى', 'منى أحمد'],
    ['منى أحمد', 'منى علي'],
  ])('for "%s" and then "%s" makes a possible duplicate', async (before, after) => {
    await booked('18:00', before);
    await booked('19:00', after);
    expect((await patients()).map((patient) => [patient.name, patient.possible_duplicate])).toEqual([
      [before, false],
      [after, true],
    ]);
  });

  it('that fits two patients makes a third and does not guess', async () => {
    await api.db.query(
      `INSERT INTO patients (clinic_id, name, phone, source, created_at)
       SELECT $1, 'منى أحمد', $2, 'dashboard', $3::timestamptz FROM generate_series(1, 2)`,
      [visitor.clinicId, PHONE, new Date(api.clock.now())],
    );
    const appointment = await booked('18:00', 'منى أحمد');
    const saved = await patients();
    expect(saved).toHaveLength(3);
    expect(saved[2]).toMatchObject({ id: await patientOf(appointment.id), possible_duplicate: true });
  });

  it('with another number is another patient', async () => {
    await booked('18:00', 'منى أحمد');
    await booked('19:00', 'منى أحمد', '01055555555');
    expect(await patients()).toHaveLength(1);
    expect(await patients('01055555555')).toMatchObject([{ possible_duplicate: false }]);
  });

  it('never joins a patient of another clinic copy', async () => {
    await booked('18:00', 'منى أحمد');
    const other = await api.visitor();
    const { mona: otherMona } = await other.doctors();
    await other.book(otherMona, time('18:00'), 'منى أحمد', PHONE);
    const [mine] = await patients();
    const [theirs] = await patients(PHONE, other.clinicId);
    expect(theirs!.id).not.toBe(mine!.id);
  });

  it('makes one patient when 40 are saved at once, half of them in calls (CT-2)', async () => {
    const starts: string[] = [];
    for (const date of ['2027-01-02', '2027-01-03', '2027-01-04']) {
      const { body } = await visitor.get(`/availability?doctorId=${mona}&date=${date}`);
      starts.push(...body.slots.map((slot: Body) => slot.startsAt as string));
    }
    expect(starts.length).toBeGreaterThanOrEqual(40);
    const confirms: (() => Promise<{ status: number }>)[] = [];
    for (const start of starts.slice(0, 20)) {
      const call = await visitor.startCall();
      const { body } = await call.proposeBooking(mona, start, { patientName: 'منى أحمد', patientPhone: PHONE });
      confirms.push(() => call.confirm(body.proposalId as string));
    }

    const answers = await Promise.all([
      ...confirms.map((confirm) => confirm()),
      ...starts.slice(20, 40).map((start) => visitor.book(mona, start, 'منى أحمد', PHONE)),
    ]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([
      ...Array<number>(20).fill(200),
      ...Array<number>(20).fill(201),
    ]);
    const saved = await patients();
    expect(saved).toHaveLength(1);
    expect(await api.count('appointments', 'patient_id = $1', [saved[0]!.id])).toBe(40);
  });
});

describe('a change to an appointment', () => {
  const change = (id: string, body: object) => visitor.request('PATCH', `/appointments/${id}`, body);

  it('of the time keeps the patient', async () => {
    const appointment = await booked('18:00', 'منى أحمد');
    const before = await patientOf(appointment.id);
    await change(appointment.id, { startsAt: time('19:00') });
    expect(await patientOf(appointment.id)).toBe(before);
    expect(await patients()).toHaveLength(1);
  });

  it('of the name or number corrects a patient who has only this appointment', async () => {
    const appointment = await booked('18:00', 'مني احمد');
    const before = await patientOf(appointment.id);
    await change(appointment.id, { patientName: 'منى أحمد السيد', patientPhone: '01055555555' });
    expect(await patients()).toEqual([]);
    expect(await patients('01055555555')).toMatchObject([{ id: before, name: 'منى أحمد السيد' }]);
  });

  it('of only the spelling corrects that patient too', async () => {
    const appointment = await booked('18:00', 'مني احمد');
    await change(appointment.id, { patientName: 'منى أحمد' });
    expect((await patients()).map((patient) => patient.name)).toEqual(['منى أحمد']);
  });

  it('to the details of a known patient joins them', async () => {
    const known = await booked('18:00', 'منى أحمد');
    const wrong = await booked('19:00', 'منى أحمد', '01055555555');
    await change(wrong.id, { patientPhone: PHONE });
    expect(await patientOf(wrong.id)).toBe(await patientOf(known.id));
  });

  it('to another person leaves the patient of the other appointments as they were', async () => {
    const first = await booked('18:00', 'منى أحمد');
    const second = await booked('19:00', 'منى أحمد');
    await change(second.id, { patientName: 'خالد أحمد' });
    expect((await patients()).map((patient) => patient.name)).toEqual(['منى أحمد', 'خالد أحمد']);
    expect(await patientOf(second.id)).not.toBe(await patientOf(first.id));
  });
});

describe('the database', () => {
  it('gives every sample appointment its patient', async () => {
    const { rows } = await api.db.query<{ patients: number; wrong: number }>(
      `SELECT count(DISTINCT p.id)::int AS patients,
              (count(*) FILTER (WHERE p.name <> a.patient_name OR p.phone <> a.patient_phone OR p.source <> 'seed'))::int AS wrong
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.clinic_id = $1`,
      [visitor.clinicId],
    );
    expect(rows[0]).toEqual({ patients: 18, wrong: 0 });
    expect(await api.count('patients', 'clinic_id = $1', [visitor.clinicId])).toBe(18);
  });

  it('refuses a patient of another clinic copy on an appointment', async () => {
    const appointment = await booked('18:00', 'منى أحمد');
    const other = await api.visitor();
    const { rows } = await api.db.query<{ id: string }>('SELECT id FROM patients WHERE clinic_id = $1 LIMIT 1', [
      other.clinicId,
    ]);
    await expect(
      api.db.query('UPDATE appointments SET patient_id = $1 WHERE id = $2', [rows[0]!.id, appointment.id]),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('refuses to delete a patient who has appointments', async () => {
    const appointment = await booked('18:00', 'منى أحمد');
    await expect(
      api.db.query('DELETE FROM patients WHERE id = $1', [await patientOf(appointment.id)]),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

it('gives a patient to appointments that were saved before there were patients', async () => {
  const url = new URL(api.databaseUrl);
  const admin = new Client({ connectionString: api.databaseUrl });
  await admin.connect();
  const name = `${url.pathname.slice(1)}_old`;
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  url.pathname = `/${name}`;

  const old = new Client({ connectionString: url.href });
  await old.connect();
  try {
    await old.query(readFileSync(join(__dirname, '../migrations/001_init.sql'), 'utf8'));
    await old.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
                     INSERT INTO schema_migrations (name) VALUES ('001_init.sql')`);
    for (const id of [1, 2]) {
      await old.query(
        `WITH clinic AS (
           INSERT INTO clinics (visitor_id, name_ar, name_en, address_ar, address_en, phone, created_at, expires_at)
           VALUES (gen_random_uuid(), 'x', 'x', 'x', 'x', $1, '2026-12-28T10:00Z', '2026-12-29T10:00Z') RETURNING id
         ), doctor AS (
           INSERT INTO doctors (clinic_id, position, name_ar, name_en, specialty, appointment_minutes)
           SELECT id, 1, 'x', 'x', 'general', 30 FROM clinic RETURNING id, clinic_id
         )
         INSERT INTO appointments (clinic_id, doctor_id, patient_name, patient_phone, starts_at, ends_at, source, status)
         SELECT clinic_id, id, a.name, '01112345678', '2026-12-29T08:00Z'::timestamptz + a.at * interval '1 hour',
                '2026-12-29T08:30Z'::timestamptz + a.at * interval '1 hour', a.source, a.status
         FROM doctor, (VALUES (1, 'فاطمة أحمد', 'seed', 'booked'), (2, 'فَاطمه  احمد', 'ai', 'cancelled'),
                              (3, 'فاطمة', 'ai', 'booked'), (4, 'عمر أحمد', 'dashboard', 'booked')) AS a (at, name, source, status)`,
        [`0${id}`],
      );
    }

    const run = spawnSync(process.execPath, ['scripts/migrate.mjs'], {
      cwd: join(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: url.href },
      encoding: 'utf8',
    });
    expect([run.status, run.stderr]).toEqual([0, '']);

    const { rows } = await old.query<{ line: string }>(
      `SELECT p.name || ' ' || p.source || ' ' || p.possible_duplicate || ' ' || string_agg(a.patient_name, ' + ' ORDER BY a.starts_at) AS line
       FROM patients p JOIN appointments a ON a.patient_id = p.id AND a.clinic_id = p.clinic_id
       GROUP BY p.id ORDER BY p.clinic_id, min(a.starts_at)`,
    );
    const each = [
      'فاطمة أحمد seed false فاطمة أحمد + فَاطمه  احمد',
      'فاطمة ai true فاطمة',
      'عمر أحمد dashboard false عمر أحمد',
    ];
    expect(rows.map((row) => row.line)).toEqual([...each, ...each]);
  } finally {
    await old.end();
  }
});
