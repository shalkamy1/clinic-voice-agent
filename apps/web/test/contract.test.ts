import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import { addDays, dateOf } from '@/lib/time';
import { startMock } from '../mock/server';
import { checkExchange, seen } from './contract';

/**
 * Every request of the website, sent to the mock. Both sides are checked against docs/openapi.yaml,
 * so neither can drift from what the real API will do.
 */
let mock: Awaited<ReturnType<typeof startMock>>;
let cookie = '';

beforeAll(async () => {
  mock = await startMock(0);
});
afterAll(() => mock.close());

const control = (name: string, body: object = {}) =>
  realFetch(`http://127.0.0.1:${mock.port}/__mock/${name}`, { method: 'POST', body: JSON.stringify(body) });
const realFetch = globalThis.fetch;

beforeEach(async () => {
  cookie = '';
  await control('reset');
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const url = path.replace(/^\/api/, '');
    const response = await realFetch(`http://127.0.0.1:${mock.port}${url}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), cookie },
    });
    const set = response.headers.get('set-cookie')?.split(';')[0];
    if (set) cookie = [...cookie.split('; ').filter((old) => old.split('=')[0] !== set.split('=')[0]), set].join('; ');
    const sent = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    checkExchange(init.method ?? 'GET', url, sent, response.status, await response.clone().json());
    return response;
  });
});

/** The client hides what went wrong with a request, so contract errors are looked for here. */
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: unknown) => (error instanceof ApiError ? error : String(error)),
  );
const code = async (work: Promise<unknown>) => {
  const error = await refusal(work);
  return error instanceof ApiError ? error.code : error;
};

test('session, role and updates', async () => {
  expect(await code(api.session())).toBe('no_session');
  const session = await api.startSession();
  expect(await api.startSession()).toMatchObject({ clinicId: session.clinicId });
  expect(session.role).toBe('manager');
  await api.setRole('receptionist');
  expect((await api.session()).role).toBe('receptionist');
  expect(await code(api.setInsurers([]))).toBe('manager_only');
  expect((await api.updates()).openEmergencies).toEqual([]);
  await control('expire');
  expect(await code(api.updates())).toBe('session_expired');
  cookie = '';
  await control('full');
  expect(await code(api.startSession())).toBe('demo_full');
});

test('booking, moving and cancelling by hand', async () => {
  const { now } = await api.startSession();
  const doctorId = (await api.settings()).doctors[0]!.doctor.id;
  // The first of the next days on which this doctor has free times
  let date = dateOf(now);
  let { slots } = await api.freeTimes({ doctorId, date });
  while (slots.length < 3) {
    date = addDays(date, 1);
    ({ slots } = await api.freeTimes({ doctorId, date }));
  }
  const [first, second] = slots;
  const wanted = { doctorId, startsAt: first!.startsAt, patientName: 'سمير فؤاد', patientPhone: '٠١٠٠ ٠٠٠ ٠٠٤٤' };
  const made = await api.addAppointment(wanted);
  expect(made).toMatchObject({ patientPhone: '01000000044', source: 'dashboard', status: 'booked' });

  const again = await refusal(api.addAppointment(wanted));
  expect(again).toMatchObject({ code: 'slot_unavailable', details: { reason: 'taken' } });
  expect((again as ApiError).details.alternatives).toHaveLength(2);
  expect(await code(api.addAppointment({ ...wanted, patientPhone: '12' }))).toBe('invalid_phone');
  expect(await code(api.addAppointment({ ...wanted, patientName: 'س' }))).toBe('validation_failed');

  const moved = await api.changeAppointment(made.id, { startsAt: second!.startsAt });
  expect(moved).toMatchObject({ id: made.id, startsAt: second!.startsAt });
  const onDay = async () => (await api.schedule(date)).doctors[0]!.appointments.map(({ id }) => id);
  expect(await onDay()).toContain(made.id);
  expect((await api.cancelAppointment(made.id)).status).toBe('cancelled');
  expect(await onDay()).not.toContain(made.id);
  expect(await code(api.changeAppointment(made.id, { patientName: 'سمير علي' }))).toBe('appointment_cancelled');
});

test('calls, callbacks and totals', async () => {
  await api.startSession();
  expect((await api.calls()).calls).toEqual([]);
  expect(await api.stats()).toEqual({ calls: 0, bookings: 0, handovers: 0, handoverReasons: [], attendance: expect.any(Object) });
  await control('callback');
  await control('emergency', { phone: 'none' });
  const { callbacks } = await api.callbacks();
  expect(callbacks.map(({ reason }) => reason)).toEqual(['emergency', 'unanswered_question']);
  expect((await api.updates()).openEmergencies).toEqual([callbacks[0]!.id]);
  await api.setCallbackStatus(callbacks[0]!.id, 'called');
  expect((await api.updates()).openEmergencies).toEqual([]);
  expect((await api.call(callbacks[0]!.callId)).callback?.status).toBe('called');
  expect(await code(api.call(crypto.randomUUID()))).toBe('not_found');
  expect((await api.stats()).handovers).toBe(2);
});

test('patients', async () => {
  await api.startSession();
  const all = await api.searchPatients({ query: '', status: null, page: 1 });
  expect([all.total, all.patients.length, all.patients[0]!.name]).toEqual([18, 18, 'أحمد سمير']);
  expect((await api.searchPatients({ query: 'فاطمه', status: null, page: 1 })).patients.map(({ name }) => name)).toEqual(['فاطمة حسن']);
  const made = await api.addPatient({ name: 'سمير فؤاد', phone: '٠١٠٠ ٠٠٠ ٠٠٤٤' });
  expect(made).toMatchObject({ phone: '01000000044', status: 'new', source: 'dashboard' });
  const twin = await refusal(api.addPatient({ name: 'سمير فؤاد', phone: '01000000044' }));
  expect(twin).toMatchObject({ code: 'patient_exists', details: { patientId: made.id } });

  const { doctor } = (await api.settings()).doctors[0]!;
  let slots: { startsAt: string }[] = [];
  for (let day = 1; slots.length === 0; day++) ({ slots } = await api.freeTimes({ doctorId: doctor.id, date: addDays(dateOf((await api.session()).now), day) }));
  const booked = await api.bookForPatient(made.id, { doctorId: doctor.id, startsAt: slots[0]!.startsAt });
  expect(booked).toMatchObject({ patientId: made.id, patientName: 'سمير فؤاد' });
  await api.changePatient(made.id, { name: 'سمير فؤاد علي' });
  await api.addNote(made.id, 'بيفضل بعد المغرب');
  const page = await api.patient(made.id);
  expect(page.patient).toMatchObject({ name: 'سمير فؤاد علي', status: 'booked', nextAppointmentAt: booked.startsAt });
  expect(page.duplicates).toEqual([]);
  expect(page.upcoming).toMatchObject([{ id: booked.id, patientName: 'سمير فؤاد علي' }]);
  expect(page.notes).toMatchObject([{ text: 'بيفضل بعد المغرب', role: 'manager' }]);
  expect(await code(api.patient(crypto.randomUUID()))).toBe('not_found');

  const dup = await api.addPatient({ name: 'سمير حسن', phone: '01000000044' });
  expect((await api.patient(made.id)).duplicates.map(({ id }) => id)).toEqual([dup.id]);
  expect(await code(api.mergePatient(made.id, made.id))).toBe('validation_failed');
  expect(await code(api.deletePatient(made.id))).toBe('patient_has_appointments');
  await api.setRole('receptionist');
  expect(await code(api.mergePatient(made.id, dup.id))).toBe('manager_only');
  expect(await code(api.deletePatient(dup.id))).toBe('manager_only');
  await api.setRole('manager');
  const merged = await api.mergePatient(made.id, dup.id);
  expect(merged).toMatchObject({ id: made.id, possibleDuplicate: false });
  expect(await code(api.patient(dup.id))).toBe('not_found');
  const removable = await api.addPatient({ name: 'مريض للحذف', phone: '01000000088' });
  expect(await api.deletePatient(removable.id)).toEqual({ deleted: true });
  expect(await code(api.patient(removable.id))).toBe('not_found');
});

test('attendance and follow-up tasks', async () => {
  const { now } = await api.startSession();
  const past = (await api.searchPatients({ query: 'كمال فتحي', status: null, page: 1 })).patients[0]!;
  expect(past.status).toBe('needs_follow_up');
  const { earlier, tasks } = await api.patient(past.id);
  expect(earlier).toMatchObject([{ attendance: 'missed' }]);
  expect(tasks).toMatchObject([{ status: 'open', reason: 'missed_appointment', missedAt: earlier[0]!.startsAt }]);
  const before = (await api.stats()).attendance;
  expect(before.missed).toBe(1);

  const visit = earlier[0]!.id;
  expect(await api.setAttendance(visit, null)).toMatchObject({ id: visit, attendance: null });
  expect((await api.patient(past.id)).tasks).toEqual([]);
  expect((await api.patient(past.id)).patient.status).toBe('new');
  await api.setAttendance(visit, 'missed');
  await api.setAttendance(visit, 'missed');
  const again = await api.patient(past.id);
  expect(again.tasks).toMatchObject([{ dueOn: dateOf(now), status: 'open' }]);

  const task = again.tasks[0]!;
  const tomorrow = addDays(dateOf(now), 1);
  expect((await api.moveTask(task.id, tomorrow)).dueOn).toBe(tomorrow);
  expect(await code(api.moveTask(task.id, addDays(dateOf(now), -1)))).toBe('validation_failed');
  expect(await api.closeTask(task.id, { outcome: 'no_answer', note: 'مقفول' })).toMatchObject({ status: 'done', outcome: 'no_answer', note: 'مقفول' });
  expect(await code(api.closeTask(task.id, { outcome: 'reached', note: null }))).toBe('task_closed');
  expect((await api.patient(past.id)).patient.status).toBe('missed');
  await api.setAttendance(visit, 'attended');
  expect((await api.patient(past.id)).tasks).toHaveLength(1);
  expect((await api.patient(past.id)).patient.status).toBe('attended');

  const added = await api.addTask(past.id, { text: 'ابعتله العنوان', dueOn: dateOf(now) });
  expect(added).toMatchObject({ reason: 'by_hand', text: 'ابعتله العنوان', missedAt: null });
  expect((await api.patient(past.id)).tasks.map(({ id }) => id)).toEqual([added.id, task.id]);

  await control('callback');
  const followUp = await api.followUp();
  expect(followUp.callbacks).toHaveLength(1);
  expect(followUp.tasks.map(({ id }) => id)).toContain(added.id);

  let next = await api.schedule(tomorrow);
  for (let day = 2; !next.doctors.some(({ appointments }) => appointments.length); day++) next = await api.schedule(addDays(dateOf(now), day));
  const coming = next.doctors.flatMap(({ appointments }) => appointments)[0]!;
  expect(await code(api.setAttendance(coming.id, 'attended'))).toBe('appointment_not_started');
  await api.cancelAppointment(coming.id);
  expect(await code(api.setAttendance(coming.id, 'attended'))).toBe('appointment_cancelled');
});

test('the account of a patient', async () => {
  await api.startSession();
  expect(await api.account()).toEqual({ account: null });
  expect(await code(api.accountCalls())).toBe('not_logged_in');
  const me = { phone: '01000000044', password: 'made-up-password' };
  const made = await api.register({ name: 'سمير فؤاد', ...me });
  expect(await api.account()).toEqual(made);
  expect(await code(api.register({ name: 'سمير فؤاد', ...me }))).toBe('account_exists');
  await control('callback');
  await control('chat');
  const { calls } = await api.accountCalls();
  expect(calls).toHaveLength(1);
  expect((await api.accountCall(calls[0]!.id)).transcript).toHaveLength(3);
  expect(await api.logOut()).toEqual({ account: null });
  expect(await code(api.accountCalls())).toBe('not_logged_in');
  for (let i = 0; i < 5; i++) expect(await code(api.logIn({ ...me, password: 'wrong' }))).toBe('wrong_login');
  expect(await code(api.logIn(me))).toBe('too_many_logins');
});

test('every setting', async () => {
  const { now } = await api.startSession();
  const { clinic } = await api.settings();
  expect((await api.setClinic({ ...clinic, phone: '+20 100 000 0055' })).clinic.phone).toBe('01000000055');
  const added = await api.addDoctor({ nameAr: 'د. هالة', nameEn: 'Dr. Hala', specialty: 'surgery', appointmentMinutes: 45 });
  const { id } = added.doctors.at(-1)!.doctor;
  const { doctors } = await api.setHours(id, [{ weekday: 6, start: '10:00', end: '23:59' }]);
  expect(doctors.at(-1)!.hours).toHaveLength(1);
  expect((await api.changeDoctor(id, { active: false })).doctors.at(-1)!.doctor.active).toBe(false);
  const busy = (await api.schedule(addDays(dateOf(now), 1))).doctors.find(({ appointments }) => appointments.length > 0);
  if (busy) expect(await code(api.changeDoctor(busy.doctor.id, { active: false }))).toBe('doctor_has_appointments');
  const day = addDays(dateOf(now), 5);
  await api.setHolidays([{ date: day, nameAr: 'جرد', nameEn: 'Stocktaking' }]);
  expect((await api.schedule(day)).holiday?.nameAr).toBe('جرد');
  await api.setPrices([{ nameAr: 'كشف', nameEn: 'Check-up', priceEgp: 0 }]);
  await api.setInsurers([]);
});

test('a failing API is told apart from an answer', async () => {
  await api.startSession();
  await control('break');
  expect(await code(api.settings())).toBe('internal_error');
  await control('repair');
});

test('no request of the website was left out', () => {
  expect([...seen].sort()).toEqual(
    [
      'addDoctor', 'addPatient', 'addPatientNote', 'addPatientTask', 'bookForPatient', 'cancelAppointment', 'closeTask', 'createAppointment',
      'deletePatient', 'getAccount', 'getAccountCall', 'getCall', 'getFollowUp', 'getFreeTimes', 'getPatient', 'getSchedule', 'getSession',
      'getSettings', 'getStats', 'getUpdates', 'listAccountCalls', 'listCallbacks', 'listCalls', 'logIn', 'logOut', 'mergePatient', 'moveTask',
      'register', 'searchPatients', 'setAttendance', 'setCallbackStatus',
      'setClinic', 'setDoctorHours', 'setHolidays', 'setInsurers', 'setPrices', 'setRole', 'startSession',
      'updateAppointment', 'updateDoctor', 'updatePatient',
    ],
  );
  expect(seen.size).toBe(Object.keys(api).length);
});
