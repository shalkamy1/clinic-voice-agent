import { errorCode, TestApi, type Answer, type Body, type Visitor } from './support/api';

/** docs/CRM_REQUIREMENTS.md, 3.2 and 3.3: who came, and what is left to do for who did not. */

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

const mark = (id: string, attendance: string | null): Promise<Answer> =>
  visitor.request('PUT', `/appointments/${id}/attendance`, { attendance });
const page = async (id: string): Promise<Body> => (await visitor.get(`/patients/${id}`)).body;
const close = (id: string, outcome = 'reached', note: string | null = null): Promise<Answer> =>
  visitor.request('POST', `/tasks/${id}/close`, { outcome, note });
/** An appointment that started half an hour ago. */
async function started(name?: string, phone?: string): Promise<Body> {
  const { status, body } = await visitor.book(mona, time('18:00'), name, phone);
  if (status !== 201) throw new Error(`Not booked: ${JSON.stringify(body)}`);
  api.clock.set(time('18:30'));
  return body;
}

describe('attendance', () => {
  it('is empty until somebody marks it, and can be changed and removed', async () => {
    const { id, patientId, attendance } = await started();
    expect(attendance).toBeNull();
    for (const [value, status] of [['attended', 'attended'], ['missed', 'needs_follow_up'], [null, 'new']] as const) {
      expect(await mark(id as string, value)).toMatchObject({ status: 200, body: { id, attendance: value } });
      const found = await page(patientId as string);
      expect(found.earlier[0].attendance).toBe(value);
      expect(found.patient.status).toBe(status);
    }
    const { doctors } = (await visitor.get('/schedule?date=2026-12-29')).body;
    expect(doctors[0].appointments.find((row: Body) => row.id === id).attendance).toBeNull();
  });

  it('is possible only from the start time on, and not on a cancelled appointment', async () => {
    const { body: next } = await visitor.book(mona, time('18:00'));
    const { body: cancelled } = await visitor.book(mona, time('18:30'));
    await visitor.request('POST', `/appointments/${cancelled.id}/cancel`);
    expect(errorCode(await mark(next.id as string, 'attended'))).toBe('appointment_not_started');
    api.clock.set(time('18:30'));
    expect(errorCode(await mark(cancelled.id as string, 'missed'))).toBe('appointment_cancelled');
    api.clock.set(time('18:00'));
    expect((await mark(next.id as string, 'attended')).status).toBe(200);
    expect(errorCode(await mark(next.id as string, 'late'))).toBe('validation_failed');
    expect(errorCode(await (await api.visitor()).request('PUT', `/appointments/${next.id}/attendance`, { attendance: null }))).toBe('not_found');
  });

  it('decides the status after a follow-up and an upcoming appointment', async () => {
    const { id, patientId } = await started();
    const status = async () => (await page(patientId as string)).patient.status as string;
    expect(await status()).toBe('new');
    await mark(id as string, 'missed');
    await close((await page(patientId as string)).tasks[0].id as string);
    expect(await status()).toBe('missed');
    const { body: next } = await visitor.book(mona, time('19:00'));
    expect(await status()).toBe('booked');
    api.clock.set(time('19:00'));
    // The newest one that has a mark counts, not the newest one.
    expect(await status()).toBe('missed');
    await mark(next.id as string, 'attended');
    expect(await status()).toBe('attended');
    for (const [wanted, total] of [['attended', 1], ['missed', 0]] as const) {
      const { body } = await visitor.request('POST', '/patients/search', { query: '01112345678', status: wanted, page: 1 });
      expect(body.total).toBe(total);
    }
  });

  it('is counted in the totals, with those that nobody marked', async () => {
    const before = (await visitor.get('/stats')).body.attendance;
    const { id } = await started();
    await visitor.book(mona, time('19:00'));
    const now = async () => (await visitor.get('/stats')).body.attendance;
    const { notMarked } = await now();
    expect(notMarked).toBeGreaterThan(before.notMarked as number);
    await mark(id as string, 'missed');
    expect(await now()).toEqual({ attended: before.attended, missed: (before.missed as number) + 1, notMarked: (notMarked as number) - 1 });
  });
});

describe('the task of a missed appointment', () => {
  it('is made once, due on the same day', async () => {
    const { id, patientId } = await started('رانيا عادل', '01055555555');
    await mark(id as string, 'missed');
    const revision = await visitor.revision();
    await mark(id as string, 'missed');
    expect(await visitor.revision()).toBe(revision);
    const { tasks } = await page(patientId as string);
    expect(tasks).toEqual([
      {
        id: expect.any(String), patientId, patientName: 'رانيا عادل', patientPhone: '01055555555',
        reason: 'missed_appointment', missedAt: time('18:00'), text: null, dueOn: '2026-12-29',
        status: 'open', outcome: null, note: null, createdAt: time('18:30'), doneAt: null,
      },
    ]);
  });

  it('is made once from many windows at the same moment (CT-4)', async () => {
    const { id, patientId } = await started();
    const answers = await Promise.all(Array.from({ length: 20 }, () => mark(id as string, 'missed')));
    expect(answers.map(({ status }) => status)).toEqual(Array(20).fill(200));
    expect((await page(patientId as string)).tasks).toHaveLength(1);
  });

  it.each([null, 'attended'])('goes when the mark becomes %s, unless somebody closed it', async (other) => {
    const { id, patientId } = await started();
    const tasks = async () => (await page(patientId as string)).tasks as Body[];
    await mark(id as string, 'missed');
    await mark(id as string, other);
    expect(await tasks()).toEqual([]);

    await mark(id as string, 'missed');
    await close((await tasks())[0]!.id as string, 'no_answer', 'الموبايل مقفول');
    await mark(id as string, other);
    expect(await tasks()).toMatchObject([{ status: 'done', outcome: 'no_answer', note: 'الموبايل مقفول' }]);
    await mark(id as string, 'missed');
    expect(await tasks()).toHaveLength(1);
  });

  it('follows the appointment to another patient', async () => {
    const { id, patientId } = await started('عمر خالد');
    const { body: other } = await visitor.request('POST', '/patients', { name: 'سلمى خالد', phone: '01112345678' });
    await mark(id as string, 'missed');
    await visitor.request('PATCH', `/appointments/${id}`, { patientName: 'سلمى خالد' });
    expect((await page(patientId as string)).tasks).toEqual([]);
    expect((await page(other.id as string)).tasks).toMatchObject([{ patientName: 'سلمى خالد' }]);
  });
});

describe('a task', () => {
  let patientId: string;
  const add = (body: object): Promise<Answer> => visitor.request('POST', `/patients/${patientId}/tasks`, body);
  beforeEach(async () => {
    const { body } = await visitor.request('POST', '/patients', { name: 'سمير فؤاد', phone: '01112345678' });
    patientId = body.id as string;
  });

  it('can be added by hand', async () => {
    const { status, body } = await add({ text: ' ابعتله عنوان الفرع ', dueOn: '2026-12-30' });
    expect(status).toBe(201);
    expect(body).toMatchObject({ reason: 'by_hand', text: 'ابعتله عنوان الفرع', dueOn: '2026-12-30', status: 'open', missedAt: null });
    const found = await page(patientId);
    expect(found.tasks).toEqual([body]);
    expect(found.patient.status).toBe('needs_follow_up');
  });

  it.each([
    [{ text: 'اتصل بيه', dueOn: '2026-12-27' }],
    [{ text: 'اتصل بيه', dueOn: '2027-12-30' }],
    [{ text: 'اتصل بيه', dueOn: '2026-12-32' }],
    [{ text: ' ', dueOn: '2026-12-28' }],
    [{ text: 'ا'.repeat(201), dueOn: '2026-12-28' }],
    [{ dueOn: '2026-12-28' }],
  ])('refuses %j', async (body) => {
    expect(errorCode(await add(body))).toBe('validation_failed');
  });

  it('is closed once, with what happened', async () => {
    const { id } = (await add({ text: 'اتصل بيه', dueOn: '2026-12-28' })).body;
    expect(errorCode(await close(id as string, 'forgot'))).toBe('validation_failed');
    expect(await close(id as string, 'booked_again', 'حجز الخميس')).toMatchObject({
      status: 200, body: { id, status: 'done', outcome: 'booked_again', note: 'حجز الخميس', doneAt: '2026-12-28T20:30:00+02:00' },
    });
    expect(errorCode(await close(id as string))).toBe('task_closed');
    expect(errorCode(await visitor.request('PATCH', `/tasks/${id}`, { dueOn: '2026-12-29' }))).toBe('task_closed');
    expect((await page(patientId)).patient.status).toBe('new');
  });

  it('can be moved to another day', async () => {
    const { id } = (await add({ text: 'اتصل بيه', dueOn: '2026-12-28' })).body;
    expect((await visitor.request('PATCH', `/tasks/${id}`, { dueOn: '2026-12-29' })).body).toMatchObject({ dueOn: '2026-12-29', status: 'open' });
    expect(errorCode(await visitor.request('PATCH', `/tasks/${id}`, { dueOn: '2026-12-27' }))).toBe('validation_failed');
  });

  it('shows the open ones first, by day, and then the closed ones', async () => {
    const ids: string[] = [];
    for (const dueOn of ['2026-12-30', '2026-12-29', '2026-12-28']) ids.push((await add({ text: dueOn, dueOn })).body.id as string);
    await close(ids[2]!);
    expect((await page(patientId)).tasks.map((row: Body) => row.text)).toEqual(['2026-12-29', '2026-12-30', '2026-12-28']);
  });

  it('belongs to one clinic copy', async () => {
    const { id } = (await add({ text: 'اتصل بيه', dueOn: '2026-12-28' })).body;
    const other = await api.visitor();
    expect(errorCode(await other.request('POST', `/patients/${patientId}/tasks`, { text: 'س', dueOn: '2026-12-28' }))).toBe('not_found');
    expect(errorCode(await other.request('POST', `/tasks/${id}/close`, { outcome: 'reached', note: null }))).toBe('not_found');
    expect(errorCode(await other.request('PATCH', `/tasks/${id}`, { dueOn: '2026-12-29' }))).toBe('not_found');
  });
});

describe('the sample data', () => {
  const find = async (query: string): Promise<Body[]> =>
    (await visitor.request('POST', '/patients/search', { query, status: null, page: 1 })).body.patients as Body[];

  // Every weekday, because the doctors do not all work on all of them.
  it.each(['26', '27', '28', '29', '30', '31'])('has a past with every kind of mark on 2026-12-%s', async (day) => {
    api.clock.set(`2026-12-${day}T00:10:00+02:00`);
    visitor = await api.visitor();
    const { attended, missed, notMarked } = (await visitor.get('/stats')).body.attendance as Record<string, number>;
    expect([attended! > 5, missed, notMarked]).toEqual([true, 1, 1]);

    const [kamal] = await find('كمال فتحي');
    const { patient, tasks, earlier } = await page(kamal!.id as string);
    expect(patient.status).toBe('needs_follow_up');
    expect(tasks).toMatchObject([{ status: 'open', reason: 'missed_appointment', missedAt: earlier[0].startsAt }]);
    expect(tasks[0].dueOn < `2026-12-${day}`).toBe(true);
  });

  it('has a family on one number, and one possible duplicate', async () => {
    expect((await find('01000000013')).map(({ name, possibleDuplicate }) => [name, possibleDuplicate])).toEqual([
      ['آدم كريم', false], ['ليان كريم', false], ['هالة فؤاد', false],
    ]);
    expect((await find('01000000016')).map(({ name, possibleDuplicate }) => [name, possibleDuplicate])).toEqual([
      ['نهى رمزي', false], ['نهى رمزي السيد', true],
    ]);
  });
});
