import { randomUUID } from 'node:crypto';
import { errorCode, TestApi, type Body, type Visitor } from './support/api';

let api: TestApi;
let visitor: Visitor;
let mona: string;
beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T12:00:00+02:00');
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
});

const CLINIC = {
  nameAr: 'عيادة',
  nameEn: 'Clinic',
  addressAr: 'القاهرة',
  addressEn: 'Cairo',
  phone: '+20 100 000 0001',
};
const DOCTOR = { nameAr: 'د. هالة', nameEn: 'Dr. Hala', specialty: 'surgery', appointmentMinutes: 45 };
const names = { nameAr: 'اسم', nameEn: 'Name' };
const doctorRow = (settings: Body, id: string): Body => settings.doctors.find((row: Body) => row.doctor.id === id);

it('lets only the manager write, and both roles read', async () => {
  await visitor.request('PUT', '/session/role', { role: 'receptionist' });
  expect((await visitor.get('/settings')).status).toBe(200);
  const revision = await visitor.revision();
  const writes: [string, string, unknown][] = [
    ['PUT', '/settings/clinic', CLINIC],
    ['POST', '/settings/doctors', DOCTOR],
    ['PATCH', `/settings/doctors/${mona}`, { active: false }],
    ['PUT', `/settings/doctors/${mona}/hours`, { hours: [] }],
    ['PUT', '/settings/holidays', { holidays: [] }],
    ['PUT', '/settings/prices', { prices: [] }],
    ['PUT', '/settings/insurers', { insurers: [] }],
  ];
  for (const [method, path, body] of writes) {
    const answer = await visitor.request(method, path, body);
    expect([path, answer.status, errorCode(answer)]).toEqual([path, 403, 'manager_only']);
  }
  expect(await visitor.revision()).toBe(revision);
});

it('saves the clinic with a cleaned phone, and its name shows in the session', async () => {
  const { body } = await visitor.request('PUT', '/settings/clinic', CLINIC);
  expect(body.clinic).toEqual({ ...CLINIC, phone: '01000000001' });
  expect((await visitor.get('/session')).body.clinicNameAr).toBe('عيادة');
  expect(errorCode(await visitor.request('PUT', '/settings/clinic', { ...CLINIC, phone: '123' }))).toBe('invalid_phone');
  expect(errorCode(await visitor.request('PUT', '/settings/clinic', { ...CLINIC, nameAr: '  ' }))).toBe('validation_failed');
});

it('adds a doctor last, active and with no hours', async () => {
  const { status, body } = await visitor.request('POST', '/settings/doctors', DOCTOR);
  expect(status).toBe(201);
  expect(body.doctors).toHaveLength(4);
  expect(body.doctors[3]).toMatchObject({ doctor: { ...DOCTOR, active: true }, hours: [] });
  for (const appointmentMinutes of [5, 12, 125]) {
    expect((await visitor.request('POST', '/settings/doctors', { ...DOCTOR, appointmentMinutes })).status).toBe(400);
  }
});

it('changes only the fields that were sent, and keeps booked appointments as they are', async () => {
  const { body: booked } = await visitor.book(mona, '2026-12-29T18:00:00+02:00');
  const { body } = await visitor.request('PATCH', `/settings/doctors/${mona}`, { appointmentMinutes: 60 });
  expect(doctorRow(body, mona).doctor).toMatchObject({ nameEn: 'Dr. Mona El-Sayed', appointmentMinutes: 60, active: true });
  const day = (await visitor.get('/schedule?date=2026-12-29')).body;
  expect(day.doctors[0].appointments).toContainEqual(booked);
  expect((await visitor.request('PATCH', `/settings/doctors/${mona}`, {})).status).toBe(400);
});

it('refuses to make a doctor with future appointments inactive', async () => {
  const { karim } = await visitor.doctors();
  const deactivate = () => visitor.request('PATCH', `/settings/doctors/${karim}`, { active: false });
  expect(errorCode(await deactivate())).toBe('doctor_has_appointments');
  // Karim's last seed appointment is on 30 December.
  api.clock.set('2026-12-29T11:00:00+02:00');
  await api.db.query(`UPDATE appointments SET status = 'cancelled' WHERE doctor_id = $1 AND starts_at > $2`, [
    karim,
    '2026-12-29T11:00:00+02:00',
  ]);
  const { status, body } = await deactivate();
  expect(status).toBe(200);
  expect(doctorRow(body, karim).doctor.active).toBe(false);
  // The clinic's opening hours no longer count him.
  expect(body.openingHours).toContainEqual({ weekday: 1, start: '17:00', end: '22:00' });
});

it('replaces the hours of one doctor', async () => {
  const hours = [
    { weekday: 5, start: '18:00', end: '23:59' },
    { weekday: 5, start: '00:00', end: '02:00' },
    { weekday: 5, start: '02:00', end: '03:00' },
  ];
  const { body } = await visitor.request('PUT', `/settings/doctors/${mona}/hours`, { hours });
  expect(doctorRow(body, mona).hours).toEqual([hours[1], hours[2], hours[0]]);
  expect(body.openingHours.filter((range: Body) => range.weekday === 5)).toEqual([
    { weekday: 5, start: '00:00', end: '03:00' },
    { weekday: 5, start: '18:00', end: '23:59' },
  ]);
});

it.each([
  ['ends before it starts', [{ weekday: 1, start: '12:00', end: '11:00' }], 'hours.0.end'],
  ['is empty', [{ weekday: 1, start: '12:00', end: '12:00' }], 'hours.0.end'],
  [
    'overlaps',
    [
      { weekday: 1, start: '09:00', end: '12:00' },
      { weekday: 1, start: '11:59', end: '13:00' },
    ],
    'hours.1',
  ],
  ['ends at 24:00', [{ weekday: 1, start: '12:00', end: '24:00' }], 'hours.0.end'],
])('refuses hours where a range %s', async (_, hours, path) => {
  const answer = await visitor.request('PUT', `/settings/doctors/${mona}/hours`, { hours });
  expect(errorCode(answer)).toBe('validation_failed');
  expect(answer.body.error.details.fields[0].path).toBe(path);
});

it('replaces holidays, prices and insurers, and keeps their order', async () => {
  const holidays = [
    { date: '2027-02-02', ...names },
    { date: '2027-01-01', ...names },
  ];
  expect((await visitor.request('PUT', '/settings/holidays', { holidays })).body.holidays).toEqual([holidays[1], holidays[0]]);
  const twice = await visitor.request('PUT', '/settings/holidays', { holidays: [holidays[0], holidays[0]] });
  expect(twice.body.error.details.fields[0].path).toBe('holidays.1.date');

  const prices = [
    { nameAr: 'ب', nameEn: 'B', priceEgp: 0 },
    { nameAr: 'أ', nameEn: 'A', priceEgp: 1_000_000 },
  ];
  expect((await visitor.request('PUT', '/settings/prices', { prices })).body.prices).toEqual(prices);
  const negative = { prices: [{ ...names, priceEgp: -1 }] };
  expect((await visitor.request('PUT', '/settings/prices', negative)).status).toBe(400);

  const insurers = [{ nameAr: 'ب', nameEn: 'B' }, { nameAr: 'أ', nameEn: 'A' }];
  expect((await visitor.request('PUT', '/settings/insurers', { insurers })).body.insurers).toEqual(insurers);
  const { body } = await visitor.request('PUT', '/settings/insurers', { insurers: [] });
  expect(body.insurers).toEqual([]);
});

it('does not know the doctor of another copy', async () => {
  const other = await (await api.visitor()).doctors();
  for (const id of [other.mona, randomUUID()]) {
    expect(errorCode(await visitor.request('PATCH', `/settings/doctors/${id}`, { active: true }))).toBe('not_found');
    expect(errorCode(await visitor.request('PUT', `/settings/doctors/${id}/hours`, { hours: [] }))).toBe('not_found');
  }
});
