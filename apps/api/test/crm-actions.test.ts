import { randomUUID } from 'node:crypto';
import { errorCode, TestApi, type Body, type Visitor } from './support/api';

/** docs/CRM_REQUIREMENTS.md: unified follow-up (FR-FUP-4), merge (FR-PAT-10, CT-8), delete (FR-PAT-11), and CT-6. */

const PHONE = '01112345678';
const OTHER_PHONE = '01055555555';
const time = (date: string, hour: string): string => `${date}T${hour}:00+02:00`;

let api: TestApi;
let visitor: Visitor;
let mona: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T20:30:00+02:00');
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
});

const addPatient = async (name: string, phone = PHONE): Promise<Body> => {
  const { status, body } = await visitor.request('POST', '/patients', { name, phone });
  if (status !== 201) throw new Error(`Not added: ${JSON.stringify(body)}`);
  return body;
};
const detail = async (id: string): Promise<Body> => (await visitor.get(`/patients/${id}`)).body;
const find = async (query: string): Promise<Body[]> =>
  (await visitor.request('POST', '/patients/search', { query, status: null, page: 1 })).body.patients as Body[];

describe('unified follow-up', () => {
  it('returns emergencies first, callbacks with patientId, and tasks ordered open first by due date', async () => {
    const patient = await addPatient('رانيا عادل', OTHER_PHONE);
    const callNormal = await visitor.startCall();
    await callNormal.callback({ reason: 'caller_asked', name: 'رانيا عادل', phone: OTHER_PHONE, summary: 'عايزة تكلم الاستقبال' });
    api.clock.forward(1);
    const callUnknown = await visitor.startCall();
    await callUnknown.callback({ reason: 'unanswered_question', name: 'حد جديد', phone: '01299999999', summary: 'بيسأل عن الجراج' });
    api.clock.forward(1);
    const callEmergency = await visitor.startCall();
    await callEmergency.callback({ reason: 'emergency', name: 'هاني سعيد', phone: '01077777777', summary: 'نزيف' });

    const { body: todayTask } = await visitor.request('POST', `/patients/${patient.id}/tasks`, { text: 'اتصل اليوم', dueOn: '2026-12-28' });
    const { body: laterTask } = await visitor.request('POST', `/patients/${patient.id}/tasks`, { text: 'متابعة لاحقة', dueOn: '2026-12-30' });
    const { body: doneTask } = await visitor.request('POST', `/patients/${patient.id}/tasks`, { text: 'مهمة مقفولة', dueOn: '2026-12-29' });
    await visitor.request('POST', `/tasks/${doneTask.id}/close`, { outcome: 'reached', note: 'تم' });

    const { status, body } = await visitor.get('/follow-up');
    expect(status).toBe(200);
    expect(body.callbacks.map((c: Body) => [c.reason, c.patientId])).toEqual([
      ['emergency', null],
      ['unanswered_question', null],
      ['caller_asked', patient.id],
    ]);
    // Open tasks come first by due date (seed overdue task for كمال فتحي, then today, then later), then closed.
    const open = (body.tasks as Body[]).filter((t) => t.status === 'open');
    const closed = (body.tasks as Body[]).filter((t) => t.status === 'done');
    expect(open.map((t) => t.patientName)).toContain('كمال فتحي');
    expect(open.slice(-2).map((t) => t.id)).toEqual([todayTask.id, laterTask.id]);
    expect(closed.map((t) => t.id)).toEqual([doneTask.id]);
  });

  it('keeps follow-up data isolated between clinic copies (C-NFR-2)', async () => {
    const other = await api.visitor();
    const { body } = await other.get('/follow-up');
    expect(body.callbacks).toEqual([]);
    const mineIds = new Set(((await visitor.get('/follow-up')).body.tasks as Body[]).map((t) => t.id));
    expect((body.tasks as Body[]).some((t) => mineIds.has(t.id))).toBe(false);
  });
});

describe('merging patients (FR-PAT-10, CT-8)', () => {
  it('moves appointments, notes, tasks, callbacks and calls, and updates duplicate flags', async () => {
    const first = await addPatient('منى أحمد', PHONE);
    const second = await addPatient('منى علي', PHONE);
    expect((await detail(first.id)).duplicates.map((p: Body) => p.id)).toEqual([second.id]);
    expect((await detail(second.id)).duplicates.map((p: Body) => p.id)).toEqual([first.id]);

    // Past appointment for `second` keeps its original booked name/phone after merge.
    const { body: past } = await visitor.book(mona, time('2026-12-29', '18:00'), 'منى علي', PHONE);
    api.clock.set(time('2026-12-29', '18:30'));
    await visitor.request('PUT', `/appointments/${past.id}/attendance`, { attendance: 'missed' });

    // Upcoming appointment for `second` via a call adopts `first`'s name/phone after merge.
    const call = await visitor.startCall();
    const upcoming = await call.booked(mona, time('2026-12-30', '18:00'), { patientName: 'منى علي', patientPhone: PHONE });
    await call.callback({ reason: 'caller_asked', name: 'منى علي', phone: PHONE, summary: 'طلب تعديل' });
    await call.end('completed', { summary: 'حجزت كشف' });

    await visitor.request('POST', `/patients/${second.id}/notes`, { text: 'ملاحظة على الملف التاني' });
    await visitor.request('POST', `/patients/${second.id}/tasks`, { text: 'مهمة يدوية', dueOn: '2026-12-30' });

    const merged = await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: second.id });
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ id: first.id, name: 'منى أحمد', possibleDuplicate: false });
    expect(errorCode(await visitor.get(`/patients/${second.id}`))).toBe('not_found');

    const kept = await detail(first.id);
    expect(kept.duplicates).toEqual([]);
    expect(kept.earlier).toMatchObject([{ id: past.id, patientName: 'منى علي', patientPhone: PHONE, attendance: 'missed' }]);
    expect(kept.upcoming).toMatchObject([{ id: upcoming.id, patientName: 'منى أحمد', patientPhone: PHONE }]);
    expect(kept.notes).toMatchObject([{ text: 'ملاحظة على الملف التاني' }]);
    expect(kept.tasks).toHaveLength(2);
    expect(kept.callbacks).toMatchObject([{ callId: call.id }]);
    expect(kept.calls).toMatchObject([{ id: call.id }]);
  });

  it('refuses receptionist, self-merge, and other-clinic patients', async () => {
    const first = await addPatient('منى أحمد', PHONE);
    const second = await addPatient('منى علي', PHONE);
    const other = await api.visitor();
    const { body: foreign } = await other.request('POST', '/patients', { name: 'سارة علي', phone: PHONE });

    expect(errorCode(await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: first.id }))).toBe('validation_failed');
    expect(errorCode(await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: foreign.id }))).toBe('not_found');
    expect(errorCode(await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: randomUUID() }))).toBe('not_found');

    await visitor.request('PUT', '/session/role', { role: 'receptionist' });
    expect(errorCode(await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: second.id }))).toBe('manager_only');
    await visitor.request('PUT', '/session/role', { role: 'manager' });
    expect((await visitor.get(`/patients/${second.id}`)).status).toBe(200);
  });

  it('rolls back everything when a merge fails halfway (CT-8)', async () => {
    const first = await addPatient('منى أحمد', PHONE);
    const second = await addPatient('منى علي', PHONE);
    const { body: upcoming } = await visitor.book(mona, time('2026-12-29', '18:00'), 'منى علي', PHONE);
    await visitor.request('POST', `/patients/${second.id}/notes`, { text: 'ملاحظة مهمة' });
    await visitor.request('POST', `/patients/${second.id}/tasks`, { text: 'مهمة مهمة', dueOn: '2026-12-29' });

    await api.db.query(`
      CREATE OR REPLACE FUNCTION fail_merge_delete() RETURNS trigger AS $$
      BEGIN
        IF OLD.id = '${second.id}'::uuid THEN
          RAISE EXCEPTION 'simulated failure during merge';
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_merge_delete BEFORE DELETE ON patients
      FOR EACH ROW EXECUTE FUNCTION fail_merge_delete();
    `);
    try {
      const answer = await visitor.request('POST', `/patients/${first.id}/merge`, { fromPatientId: second.id });
      expect(answer.status).toBe(500);
    } finally {
      await api.db.query('DROP TRIGGER IF EXISTS trg_fail_merge_delete ON patients; DROP FUNCTION IF EXISTS fail_merge_delete();');
    }

    const secondAfter = await detail(second.id);
    expect(secondAfter.patient.id).toBe(second.id);
    expect(secondAfter.upcoming).toMatchObject([{ id: upcoming.id, patientName: 'منى علي' }]);
    expect(secondAfter.notes).toMatchObject([{ text: 'ملاحظة مهمة' }]);
    expect(secondAfter.tasks).toMatchObject([{ text: 'مهمة مهمة' }]);
    expect((await detail(first.id)).upcoming).toEqual([]);
    expect((await detail(first.id)).notes).toEqual([]);
    expect((await detail(first.id)).tasks).toEqual([]);
  });
});

describe('deleting a patient (FR-PAT-11)', () => {
  it('refuses when an upcoming booked appointment exists', async () => {
    const patient = await addPatient('رانيا عادل', OTHER_PHONE);
    await visitor.book(mona, time('2026-12-29', '18:00'), 'رانيا عادل', OTHER_PHONE);
    const answer = await visitor.request('DELETE', `/patients/${patient.id}`);
    expect([answer.status, errorCode(answer)]).toEqual([409, 'patient_has_appointments']);
    expect((await visitor.get(`/patients/${patient.id}`)).status).toBe(200);
  });

  it('deletes past records while keeping calls and unlinked callbacks, and updates duplicates', async () => {
    const first = await addPatient('منى أحمد', PHONE);
    const second = await addPatient('منى علي', PHONE);
    const call = await visitor.startCall();
    await call.booked(mona, time('2026-12-29', '18:00'), { patientName: 'منى علي', patientPhone: PHONE });
    await call.callback({ reason: 'caller_asked', name: 'منى علي', phone: PHONE, summary: 'طلب اتصال' });
    await call.end('completed', { summary: 'ملخص المكالمة' });
    api.clock.set(time('2026-12-29', '18:30'));
    await visitor.request('POST', `/patients/${second.id}/notes`, { text: 'ملاحظة' });
    await visitor.request('POST', `/patients/${second.id}/tasks`, { text: 'مهمة', dueOn: '2026-12-29' });

    const deleted = await visitor.request('DELETE', `/patients/${second.id}`);
    expect([deleted.status, deleted.body]).toEqual([200, { deleted: true }]);
    expect(errorCode(await visitor.get(`/patients/${second.id}`))).toBe('not_found');

    // Calls remain intact in the calls list and call detail.
    const calls = (await visitor.get('/calls')).body.calls as Body[];
    expect(calls.some((c) => c.id === call.id)).toBe(true);
    expect((await visitor.get(`/calls/${call.id}`)).body.call.summary).toBe('ملخص المكالمة');

    // Callback remains with patientId: null.
    const followUp = (await visitor.get('/follow-up')).body;
    expect(followUp.callbacks).toMatchObject([{ callId: call.id, patientId: null }]);
    expect(followUp.tasks.some((t: Body) => t.patientId === second.id)).toBe(false);

    // Remaining relative is no longer flagged as duplicate.
    expect((await detail(first.id)).duplicates).toEqual([]);
    expect((await find('منى أحمد'))[0]!.possibleDuplicate).toBe(false);
  });

  it('refuses receptionist and other-clinic patients', async () => {
    const patient = await addPatient('رانيا عادل', OTHER_PHONE);
    const other = await api.visitor();
    expect(errorCode(await other.request('DELETE', `/patients/${patient.id}`))).toBe('not_found');
    await visitor.request('PUT', '/session/role', { role: 'receptionist' });
    expect(errorCode(await visitor.request('DELETE', `/patients/${patient.id}`))).toBe('manager_only');
    await visitor.request('PUT', '/session/role', { role: 'manager' });
    expect((await visitor.get(`/patients/${patient.id}`)).status).toBe(200);
  });
});

it('never sends notes, tasks, attendance, or duplicates to the AI service (CT-6)', async () => {
  const secretNote = 'ملاحظة سرية جداً عن المريض';
  const secretTask = 'مهمة متابعة سرية للموظفين';
  const patient = await addPatient('منى أحمد', PHONE);
  await addPatient('منى علي', PHONE);
  const { body: past } = await visitor.book(mona, time('2026-12-29', '18:00'), 'منى أحمد', PHONE);
  api.clock.set(time('2026-12-29', '18:30'));
  await visitor.request('PUT', `/appointments/${past.id}/attendance`, { attendance: 'missed' });
  await visitor.request('POST', `/patients/${patient.id}/notes`, { text: secretNote });
  await visitor.request('POST', `/patients/${patient.id}/tasks`, { text: secretTask, dueOn: '2026-12-29' });

  const call = await visitor.startCall();
  const responses = [
    await call.times({ doctorId: mona, when: { said: 'بكرة', day: { kind: 'tomorrow' }, time: { kind: 'any' } } }),
    await call.search('منى أحمد', PHONE),
    await call.callback({ name: 'منى أحمد', phone: PHONE, summary: 'طلب' }),
    await call.proposeBooking(mona, time('2026-12-30', '18:00'), { patientName: 'منى أحمد', patientPhone: PHONE }),
  ];
  responses.push(await call.confirm(responses[3]!.body.proposalId as string), await call.end());
  const raw = JSON.stringify(responses.map(({ body }) => body as object));
  for (const forbidden of ['notes', 'tasks', 'attendance', 'patientId', 'possibleDuplicate', 'duplicates', secretNote, secretTask, 'منى علي']) {
    expect(raw).not.toContain(forbidden);
  }
});
