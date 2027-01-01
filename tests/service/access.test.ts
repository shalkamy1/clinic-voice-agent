/** Who can see and change what, and one time for one patient, on the compiled API with a real database. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MANY_CALLS, newDatabase, type Running, startApi } from '../stack.ts';
import { ai, call, query, send, Visitor } from './client.ts';

let api: Running;
let database: string;
before(async () => {
  database = await newDatabase(Number(process.env.QA_PG_PORT));
  api = await startApi(database, MANY_CALLS);
});
after(() => api.stop());

const TIME = '2027-01-05T10:00:00+02:00';
const patient = { patientName: 'سمير فؤاد', patientPhone: '01000000044' };

test('40 people press save for the same time at once, half on the dashboard and half in calls: one is saved', async () => {
  const visitor = await Visitor.open(api);
  const [doctorId] = await visitor.doctors();
  const proposals = await Promise.all(
    Array.from({ length: 20 }, async () => {
      const { id } = await call(api, visitor.clinicId);
      const { status, body } = await ai(api, 'POST', `${id}/proposals`, { kind: 'book', callerTurn: 1, doctorId, startsAt: TIME, ...patient });
      assert.equal(status, 201, JSON.stringify(body));
      return `${id}/proposals/${body.proposalId as string}/confirm`;
    }),
  );
  const answers = await Promise.all([
    ...proposals.map((path) => ai(api, 'POST', path, { callerTurn: 2, callerSaid: 'أيوه' })),
    ...proposals.map(() => visitor.ask('POST', '/appointments', { doctorId, startsAt: TIME, ...patient })),
  ]);
  assert.equal(answers.filter(({ status }) => status < 300).length, 1);
  assert.equal(answers.filter(({ code }) => code === 'slot_unavailable').length, 39);
  const saved = await query(database, `SELECT 1 FROM appointments WHERE clinic_id = $1 AND starts_at = $2 AND status = 'booked'`, [visitor.clinicId, TIME]);
  assert.equal(saved.length, 1);
});

test('two visitors never see or change each other’s clinic', async () => {
  const [mine, other] = await Promise.all([Visitor.open(api), Visitor.open(api)]);
  assert.notEqual(mine.clinicId, other.clinicId);
  const [doctorId] = await other.doctors();
  const booked = await other.ask('POST', '/appointments', { doctorId, startsAt: TIME, ...patient });
  const { id: callId } = await call(api, other.clinicId);
  const callback = await ai(api, 'PUT', `${callId}/callback`, { reason: 'caller_asked', summary: 'عايز موظف' });

  const { body: otherPatient } = await other.ask('POST', '/patients', { name: 'مريض آخر', phone: '01000000088' });
  const { body: otherPatientTwo } = await other.ask('POST', '/patients', { name: 'مريض ثاني', phone: '01000000088' });

  for (const [method, path, body] of [
    ['PATCH', `/appointments/${booked.body.id}`, { patientName: 'حد تاني' }],
    ['POST', `/appointments/${booked.body.id}/cancel`, undefined],
    ['GET', `/calls/${callId}`, undefined],
    ['PATCH', `/callbacks/${callback.body.id}`, { status: 'done' }],
    ['PATCH', `/settings/doctors/${doctorId}`, { nameAr: 'د. حد تاني' }],
    ['GET', `/availability?doctorId=${doctorId}&date=2027-01-05`, undefined],
    ['POST', `/patients/${otherPatient.id}/merge`, { fromPatientId: otherPatientTwo.id }],
    ['DELETE', `/patients/${otherPatient.id}`, undefined],
  ] as const) {
    assert.equal((await mine.ask(method, path, body)).code, 'not_found', `${method} ${path}`);
  }
  assert.deepEqual((await mine.ask('GET', '/calls')).body.calls, []);
  assert.deepEqual((await mine.ask('GET', '/callbacks')).body.callbacks, []);
  assert.deepEqual((await mine.ask('GET', '/follow-up')).body.callbacks, []);
  const mineTasks = (await mine.ask('GET', '/follow-up')).body.tasks as { patientId: string }[];
  assert.equal(mineTasks.some((t) => t.patientId === otherPatient.id), false);
  // Nor can a call in one copy find an appointment in another.
  const { id } = await call(api, mine.clinicId);
  const found = await ai(api, 'POST', `${id}/appointments/search`, { phone: patient.patientPhone, name: patient.patientName });
  assert.deepEqual(found.body, { appointments: [] });
});

test('the receptionist reads the settings and every write is refused by the API', async () => {
  const visitor = await Visitor.open(api);
  const { body: settings } = await visitor.ask('GET', '/settings');
  const doctor = settings.doctors[0].doctor.id as string;
  const { body: firstPatient } = await visitor.ask('POST', '/patients', { name: 'منى أولى', phone: '01000000091' });
  const { body: secondPatient } = await visitor.ask('POST', '/patients', { name: 'منى ثانية', phone: '01000000091' });
  const { body: thirdPatient } = await visitor.ask('POST', '/patients', { name: 'مريض للحذف', phone: '01000000092' });
  const writes = [
    ['PUT', '/settings/clinic', settings.clinic],
    ['POST', '/settings/doctors', { nameAr: 'د. هالة', nameEn: 'Dr. Hala', specialty: 'general', appointmentMinutes: 30 }],
    ['PATCH', `/settings/doctors/${doctor}`, { appointmentMinutes: 20 }],
    ['PUT', `/settings/doctors/${doctor}/hours`, { hours: [] }],
    ['PUT', '/settings/holidays', { holidays: [] }],
    ['PUT', '/settings/prices', { prices: [] }],
    ['PUT', '/settings/insurers', { insurers: [] }],
    ['POST', `/patients/${firstPatient.id}/merge`, { fromPatientId: secondPatient.id }],
    ['DELETE', `/patients/${thirdPatient.id}`, undefined],
  ] as const;
  await visitor.ask('PUT', '/session/role', { role: 'receptionist' });
  for (const [method, path, body] of writes) {
    const answer = await visitor.ask(method, path, body);
    assert.deepEqual([answer.status, answer.code], [403, 'manager_only'], path);
  }
  assert.deepEqual((await visitor.ask('GET', '/settings')).body, settings);
  await visitor.ask('PUT', '/session/role', { role: 'manager' });
  for (const [method, path, body] of writes) assert.ok((await visitor.ask(method, path, body)).status < 300, path);
});

test('the AI endpoints need the secret key, and the key opens nothing else', async () => {
  const visitor = await Visitor.open(api);
  const id = crypto.randomUUID();
  assert.equal((await ai(api, 'PUT', id, { clinicId: visitor.clinicId }, 'x'.repeat(37))).code, 'bad_service_key');
  const withCookie = await send(api, 'PUT', `/v1/ai/calls/${id}`, { clinicId: visitor.clinicId }, { Cookie: visitor.cookie });
  assert.equal(withCookie.code, 'bad_service_key');
  const withKey = await send(api, 'GET', '/v1/settings', undefined, { Authorization: 'Bearer qa-service-key-qa-service-key-qa-1234' });
  assert.equal(withKey.code, 'no_session');
});
