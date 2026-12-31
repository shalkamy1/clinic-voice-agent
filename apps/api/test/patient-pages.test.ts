import { randomUUID } from 'node:crypto';
import { nameWords } from '../src/booking/names';
import { errorCode, TestApi, type Answer, type Body, type Visitor } from './support/api';

/** docs/CRM_REQUIREMENTS.md: the patient list and the page of one patient. */

const PHONE = '01112345678';
const time = (hour: string): string => `2026-12-29T${hour}:00+02:00`;

let api: TestApi;
let visitor: Visitor;
let mona: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T20:30:00+02:00'); // The copy lives until 20:30 of the next day
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
});

const search = (query = '', status: string | null = null, page = 1): Promise<Answer> =>
  visitor.request('POST', '/patients/search', { query, status, page });
const names = async (query?: string, status?: string): Promise<string[]> =>
  (await search(query, status)).body.patients.map((patient: Body) => patient.name as string);
const add = async (name: string, phone = PHONE): Promise<Body> => {
  const { status, body } = await visitor.request('POST', '/patients', { name, phone });
  if (status !== 201) throw new Error(`Not added: ${JSON.stringify(body)}`);
  return body;
};
const page = async (id: string): Promise<Body> => (await visitor.get(`/patients/${id}`)).body;
const change = (id: string, body: object): Promise<Answer> => visitor.request('PATCH', `/patients/${id}`, body);

describe('the list', () => {
  it('starts with the 12 sample patients, by name', async () => {
    const { body } = await search();
    expect(body.total).toBe(12);
    const found = body.patients.map((patient: Body) => patient.name as string);
    expect(found).toHaveLength(12);
    expect(found[0]).toBe('أحمد سمير');
    expect(found.at(-1)).toBe('يوسف خالد');
  });

  it.each([
    ['فاطمه', ['فاطمة حسن']],
    ['  حسن ', ['حسن عبد الله', 'فاطمة حسن']],
    ['سمير احمد', ['أحمد سمير']],
    ['ابراه', ['نورا إبراهيم']],
    ['مُصْطَفَى', ['هدى مصطفى']],
    ['01000000003', ['محمود علي']],
    ['٠١٠٠ ٠٠٠ ٠٠٠٣', ['محمود علي']],
    ['+20 100 000 0003', ['محمود علي']],
    ['0012', ['دينا وائل']],
    ['مش موجود', []],
    // Not wildcards
    ['%', []],
    ['_', []],
    ['\\', []],
  ])('finds "%s"', async (query, expected) => {
    expect(await names(query)).toEqual(expected);
  });

  it('gives pages of 50 and the total', async () => {
    await api.db.query(
      `INSERT INTO patients (clinic_id, name, phone, source, created_at)
       SELECT $1, 'مريض ' || n, '0111' || lpad(n::text, 7, '0'), 'dashboard', $2 FROM generate_series(1, 100) AS n`,
      [visitor.clinicId, new Date(api.clock.now())],
    );
    const pages = await Promise.all([1, 2, 3, 4].map((number) => search('', null, number)));
    expect(pages.map(({ body }) => [body.patients.length, body.total])).toEqual([[50, 112], [50, 112], [12, 112], [0, 112]]);
    const all = pages.flatMap(({ body }) => body.patients.map((patient: Body) => patient.id as string));
    expect(new Set(all).size).toBe(112);
  });

  it('refuses a page or status that does not exist', async () => {
    expect(errorCode(await search('', null, 0))).toBe('validation_failed');
    expect(errorCode(await search('', 'sick'))).toBe('validation_failed');
  });

  it('shows and filters by the status, worked out from what is saved', async () => {
    const free = await add('سمير فؤاد');
    expect(free.status).toBe('no_appointment');
    await visitor.book(mona, time('18:00'), 'رانيا عادل', '01055555555');
    expect(await names('رانيا', 'booked')).toEqual(['رانيا عادل']);
    expect(await names('رانيا', 'no_appointment')).toEqual([]);
    expect(await names('سمير فؤاد', 'no_appointment')).toEqual(['سمير فؤاد']);

    const call = await visitor.startCall();
    await call.callback({ name: 'رانيا عادل', phone: '01055555555' });
    expect(await names('', 'needs_follow_up')).toEqual(['رانيا عادل']);
    const { callbacks } = (await visitor.get('/callbacks')).body;
    await visitor.request('PATCH', `/callbacks/${callbacks[0].id}`, { status: 'called' });
    expect(await names('', 'needs_follow_up')).toEqual(['رانيا عادل']);
    await visitor.request('PATCH', `/callbacks/${callbacks[0].id}`, { status: 'done' });
    expect(await names('', 'needs_follow_up')).toEqual([]);
  });

  it('says when the next and the last appointment are, without cancelled ones', async () => {
    const { body: cancelled } = await visitor.book(mona, time('18:00'), 'رانيا عادل');
    const { body: next } = await visitor.book(mona, time('19:00'), 'رانيا عادل');
    await visitor.request('POST', `/appointments/${cancelled.id}/cancel`);
    expect((await search('رانيا')).body.patients[0]).toMatchObject({ nextAppointmentAt: next.startsAt, lastAppointmentAt: null });
    api.clock.set(time('19:00'));
    expect((await search('رانيا')).body.patients[0]).toMatchObject({
      nextAppointmentAt: null, lastAppointmentAt: next.startsAt, status: 'no_appointment',
    });
  });
});

describe('the page of a patient', () => {
  it('shows a booking made in a call, with the call', async () => {
    const call = await visitor.startCall();
    const appointment = await call.booked(mona, time('18:00'), { patientName: 'رانيا عادل', patientPhone: PHONE });
    await call.end('completed', { summary: 'حجزت كشف' });
    const { id } = (await search('رانيا')).body.patients[0];

    const found = await page(id);
    expect(found.patient).toMatchObject({ name: 'رانيا عادل', phone: PHONE, source: 'ai', status: 'booked' });
    expect(found.upcoming).toEqual([{ ...appointment, patientId: id }]);
    expect(found.calls).toMatchObject([{ id: call.id, result: 'booked', summary: 'حجزت كشف' }]);
    expect([found.earlier, found.callbacks, found.notes]).toEqual([[], [], []]);
  });

  it('shows a call once, also when it booked and moved, and only to the patients it was about', async () => {
    const call = await visitor.startCall();
    const omar = await call.booked(mona, time('18:00'), { patientName: 'عمر خالد', patientPhone: PHONE });
    await call.booked(mona, time('18:30'), { patientName: 'سلمى خالد', patientPhone: PHONE });
    const move = await call.propose({ kind: 'reschedule', appointmentId: omar.id, doctorId: mona, startsAt: time('19:00') });
    expect((await call.confirm(move.body.proposalId as string)).status).toBe(200);
    const other = await visitor.startCall();
    await other.booked(mona, time('20:00'), { patientName: 'عمر خالد', patientPhone: PHONE });

    const ids = async (query: string) =>
      (await page((await search(query)).body.patients[0].id as string)).calls.map((row: Body) => row.id as string);
    expect((await ids('عمر خالد')).sort()).toEqual([call.id, other.id].sort());
    expect(await ids('سلمى خالد')).toEqual([call.id]);
  });

  it('puts started and cancelled appointments under the earlier ones', async () => {
    const { body: first } = await visitor.book(mona, time('18:00'));
    const { body: second } = await visitor.book(mona, time('19:00'));
    const { body: third } = await visitor.book(mona, time('20:00'));
    await visitor.request('POST', `/appointments/${third.id}/cancel`);
    api.clock.set(time('18:00'));
    const found = await page(first.patientId as string);
    expect(found.upcoming.map((row: Body) => row.id as string)).toEqual([second.id]);
    expect(found.earlier.map((row: Body) => [row.id, row.status])).toEqual([[third.id, 'cancelled'], [first.id, 'booked']]);
  });

  it('shows an open callback of the patient, but never by a first name alone', async () => {
    const { id } = await add('منى أحمد');
    const call = await visitor.startCall();
    await call.callback({ name: 'مني', phone: PHONE });
    expect((await page(id)).callbacks).toEqual([]);
    // The full name comes later in the same call.
    await call.callback({ name: 'مني احمد', phone: PHONE, summary: 'تسأل عن التقسيط' });
    const found = await page(id);
    expect(found.callbacks).toMatchObject([{ callId: call.id, summary: 'تسأل عن التقسيط' }]);
    expect(found.calls).toMatchObject([{ id: call.id }]);
    expect(found.patient.status).toBe('needs_follow_up');
  });

  it('does not say to the AI service that the patient has a record', async () => {
    await add('منى أحمد');
    const call = await visitor.startCall();
    const answers = [
      await call.callback({ name: 'منى أحمد', phone: PHONE }),
      await call.proposeBooking(mona, time('18:00'), { patientName: 'منى أحمد', patientPhone: PHONE }),
    ];
    answers.push(await call.confirm(answers[1]!.body.proposalId as string), await call.search('منى أحمد', PHONE), await call.end());
    expect(JSON.stringify(answers.map(({ body }) => body as object))).not.toMatch(/patientId|possibleDuplicate|notes/);
  });
});

describe('adding and correcting', () => {
  it('adds a patient by hand', async () => {
    const added = await add('  منى أحمد ', '٠١١١٢٣٤٥٦٧٨');
    expect(added).toMatchObject({ name: 'منى أحمد', phone: PHONE, source: 'dashboard', possibleDuplicate: false });
    const { body } = await visitor.book(mona, time('18:00'), 'منى أحمد');
    expect(body.patientId).toBe(added.id);
  });

  it('refuses the same person twice, and says who it is', async () => {
    const { id } = await add('منى أحمد');
    const again = await visitor.request('POST', '/patients', { name: 'مني احمد', phone: PHONE });
    expect([again.status, errorCode(again), again.body.error.details]).toEqual([409, 'patient_exists', { patientId: id }]);
    expect((await add('منى علي')).possibleDuplicate).toBe(true);
    expect((await add('خالد أحمد')).possibleDuplicate).toBe(false);
  });

  it('refuses a number that is not a mobile', async () => {
    expect(errorCode(await visitor.request('POST', '/patients', { name: 'منى أحمد', phone: '12' }))).toBe('invalid_phone');
  });

  it('corrects upcoming appointments too, and leaves earlier and cancelled ones', async () => {
    const { body: early } = await visitor.book(mona, time('18:00'), 'مني احمد');
    const { body: cancelled } = await visitor.book(mona, time('19:00'), 'مني احمد');
    const { body: next } = await visitor.book(mona, time('20:00'), 'مني احمد');
    await visitor.request('POST', `/appointments/${cancelled.id}/cancel`);
    api.clock.set(time('18:00'));
    const corrected = await change(early.patientId as string, { name: 'منى أحمد السيد', phone: '01055555555' });
    expect(corrected.body).toMatchObject({ id: early.patientId, name: 'منى أحمد السيد', phone: '01055555555' });
    const found = await page(early.patientId as string);
    expect(found.upcoming).toMatchObject([{ id: next.id, patientName: 'منى أحمد السيد', patientPhone: '01055555555' }]);
    for (const row of found.earlier) expect(row).toMatchObject({ patientName: 'مني احمد', patientPhone: PHONE });
    // The caller is found by the new number.
    const call = await visitor.startCall();
    expect((await call.search('منى', '01055555555')).body.appointments).toHaveLength(1);
  });

  it('refuses to turn one patient into another', async () => {
    const { id } = await add('منى أحمد');
    const other = await add('منى أحمد', '01055555555');
    const answer = await change(other.id as string, { phone: PHONE });
    expect([errorCode(answer), answer.body.error.details]).toEqual(['patient_exists', { patientId: id }]);
    expect((await page(other.id as string)).patient.phone).toBe('01055555555');
  });

  it('keeps the duplicate mark on the newer record, until the name or number says otherwise', async () => {
    const older = await add('منى أحمد');
    const newer = await add('منى علي');
    expect((await change(older.id as string, { name: 'منى أحمد السيد' })).body.possibleDuplicate).toBe(false);
    expect((await change(newer.id as string, { name: 'منى علي حسن' })).body.possibleDuplicate).toBe(true);
    expect((await change(newer.id as string, { phone: '01055555555' })).body.possibleDuplicate).toBe(false);
  });
});

describe('booking from the page', () => {
  it('uses the record, also when two records look the same', async () => {
    const { id } = await add('منى أحمد');
    await api.db.query(
      `INSERT INTO patients (clinic_id, name, phone, source, created_at) VALUES ($1, 'منى أحمد', $2, 'dashboard', now())`,
      [visitor.clinicId, PHONE],
    );
    const { status, body } = await visitor.request('POST', `/patients/${id}/appointments`, { doctorId: mona, startsAt: time('18:00') });
    expect(status).toBe(201);
    expect(body).toMatchObject({ patientId: id, patientName: 'منى أحمد', patientPhone: PHONE, source: 'dashboard' });
    expect(await api.count('patients', 'clinic_id = $1 AND phone = $2', [visitor.clinicId, PHONE])).toBe(2);
  });

  it('follows the booking rules', async () => {
    const { id } = await add('منى أحمد');
    await visitor.book(mona, time('18:00'), 'حد تاني', '01055555555');
    const taken = await visitor.request('POST', `/patients/${id}/appointments`, { doctorId: mona, startsAt: time('18:00') });
    expect([errorCode(taken), taken.body.error.details.reason]).toEqual(['slot_unavailable', 'taken']);
  });
});

describe('notes', () => {
  it('keep the time and the role, newest first', async () => {
    const { id } = await add('منى أحمد');
    const note = (text: string) => visitor.request('POST', `/patients/${id}/notes`, { text });
    expect((await note(' بتفضل بعد المغرب ')).body).toMatchObject({ text: 'بتفضل بعد المغرب', role: 'manager' });
    await visitor.request('PUT', '/session/role', { role: 'receptionist' });
    api.clock.forward(60);
    await note('كلمناها');
    expect((await page(id as string)).notes).toMatchObject([
      { text: 'كلمناها', role: 'receptionist', createdAt: '2026-12-28T20:31:00+02:00' },
      { text: 'بتفضل بعد المغرب', role: 'manager' },
    ]);
    expect(errorCode(await note('   '))).toBe('validation_failed');
    expect(errorCode(await note('x'.repeat(501)))).toBe('validation_failed');
  });
});

it('keeps patients of another copy out of reach (C-NFR-2)', async () => {
  const { id } = await add('منى أحمد');
  const other = await api.visitor();
  const doctors = await other.doctors();
  for (const answer of [
    await other.get(`/patients/${id}`),
    await other.request('PATCH', `/patients/${id}`, { name: 'حد تاني' }),
    await other.request('POST', `/patients/${id}/notes`, { text: 'x' }),
    await other.request('POST', `/patients/${id}/appointments`, { doctorId: doctors.mona, startsAt: time('18:00') }),
    await visitor.get(`/patients/${randomUUID()}`),
  ]) {
    expect([answer.status, errorCode(answer)]).toEqual([404, 'not_found']);
  }
  const found = await other.request('POST', '/patients/search', { query: 'منى أحمد', status: null, page: 1 });
  expect(found.body).toEqual({ patients: [], total: 0 });
  expect((await page(id as string)).patient.name).toBe('منى أحمد');
});

it('cleans up names in the database as the code does', async () => {
  const written = ['أَحْمَد  إبراهيم', 'فاطمـــة آدم', 'هدى مصطفى', ' AHMED\tSamir ', 'عبد الله', 'ـــ'];
  const { rows } = await api.db.query<{ search_name: string }>(
    `INSERT INTO patients (clinic_id, name, phone, source, created_at)
     SELECT $1, name, $3, 'dashboard', now() FROM unnest($2::text[]) AS name RETURNING search_name`,
    [visitor.clinicId, written, PHONE],
  );
  expect(rows.map((row) => row.search_name)).toEqual(written.map((name) => nameWords(name).join(' ')));
});

it('searches 5,000 patients within 300 ms (C-NFR-4)', async () => {
  await api.db.query(
    `INSERT INTO patients (clinic_id, name, phone, source, created_at)
     SELECT $1, 'مريض رقم ' || n, '0111' || lpad(n::text, 7, '0'), 'dashboard', now() FROM generate_series(1, 5000) AS n`,
    [visitor.clinicId],
  );
  await search('مريض');
  for (const [query, status] of [['مريض', null], ['', null], ['0111000', null], ['رقم 49', 'no_appointment']] as const) {
    const start = performance.now();
    expect((await search(query, status)).status).toBe(200);
    expect(performance.now() - start).toBeLessThan(300);
  }
});
