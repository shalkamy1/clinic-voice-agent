import { randomUUID } from 'node:crypto';
import { errorCode, TestApi, type TestCall, type Visitor } from './support/api';

/** Section 8 (calls, searches, handing over, the end) and section 9 (limits). */

const TIME = '2026-12-29T18:00:00+02:00';
const WHEN = { said: 'أي وقت', day: { kind: 'any' }, time: { kind: 'any' } };
let api: TestApi;
let visitor: Visitor;
let mona: string;

async function begin(env: Record<string, string> = {}): Promise<void> {
  api = await TestApi.start(env);
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
}
afterEach(() => api.stop());

describe('starting', () => {
  it('gives the clinic, with active doctors and coming holidays only', async () => {
    await begin();
    await visitor.request('POST', '/settings/doctors', {
      nameAr: 'د. هالة', nameEn: 'Dr. Hala', specialty: 'surgery', appointmentMinutes: 30,
    });
    const { body: settings } = await visitor.get('/settings');
    await visitor.request('PATCH', `/settings/doctors/${settings.doctors[3].doctor.id}`, { active: false });
    const names = { nameAr: 'إجازة', nameEn: 'Holiday' };
    const holidays = ['2026-12-27', '2026-12-28', '2027-01-07'].map((date) => ({ date, ...names }));
    await visitor.request('PUT', '/settings/holidays', { holidays });

    const id = randomUUID();
    const { status, body } = await api.ai('PUT', id, { clinicId: visitor.clinicId });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      callId: id,
      startedAt: '2026-12-28T12:00:00+02:00',
      deadlineAt: '2026-12-28T12:03:00+02:00',
    });
    expect(body.clinic.doctors).toHaveLength(3);
    expect(body.clinic.holidays).toEqual(holidays.slice(1));
    expect(body.clinic.specialties).toHaveLength(5);
  });

  it('is safe to repeat, and refuses another clinic or an ended call', async () => {
    await begin({ CALLS_PER_VISITOR_PER_DAY: '1' });
    const call = await visitor.startCall();
    const revision = await visitor.revision();
    const again = await api.ai('PUT', call.id, { clinicId: visitor.clinicId });
    expect([again.status, again.body.callId]).toEqual([200, call.id]);
    expect(await visitor.revision()).toBe(revision);
    expect(await api.count('call_usage', 'calls = 1')).toBe(1);

    const other = await api.visitor();
    expect(errorCode(await api.ai('PUT', call.id, { clinicId: other.clinicId }))).toBe('call_id_taken');
    expect(errorCode(await api.ai('PUT', randomUUID(), { clinicId: randomUUID() }))).toBe('clinic_not_found');
    await call.end();
    expect(errorCode(await api.ai('PUT', call.id, { clinicId: visitor.clinicId }))).toBe('call_ended');
  });
});

describe('daily limits', () => {
  it('stops one visitor, then everyone, until midnight in Cairo', async () => {
    await begin({ CALLS_PER_VISITOR_PER_DAY: '2', CALLS_PER_DAY: '3' });
    const other = await api.visitor();
    const start = (who: Visitor) => api.ai('PUT', randomUUID(), { clinicId: who.clinicId });
    await visitor.startCall();
    await visitor.startCall();
    const mine = await start(visitor);
    expect([mine.status, errorCode(mine)]).toEqual([429, 'visitor_limit_reached']);
    expect(mine.body.error.details).toEqual({ resetsAt: '2026-12-29T00:00:00+02:00' });
    await other.startCall();
    expect(errorCode(await start(other))).toBe('daily_limit_reached');
    // The visitor's own limit is named first.
    expect(errorCode(await start(visitor))).toBe('visitor_limit_reached');
    // The dashboard keeps working (NFR-3).
    expect((await visitor.book(mona, TIME)).status).toBe(201);

    api.clock.set('2026-12-28T23:59:59+02:00');
    expect((await start(visitor)).status).toBe(429);
    api.clock.set('2026-12-29T00:00:00+02:00');
    expect((await start(visitor)).status).toBe(201);
  });

  it('holds when calls of many visitors start in parallel', async () => {
    await begin({ CALLS_PER_VISITOR_PER_DAY: '2', CALLS_PER_DAY: '5' });
    const visitors = [visitor, ...(await Promise.all(Array.from({ length: 5 }, () => api.visitor())))];
    const answers = await Promise.all(
      visitors.flatMap(({ clinicId }) => Array.from({ length: 4 }, () => api.ai('PUT', randomUUID(), { clinicId }))),
    );
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(5);
    expect(await api.count('calls')).toBe(5);
    expect(await api.count('call_usage', 'calls > 2')).toBe(0);
  });

  it('is not reset by a new clinic copy on the same day', async () => {
    await begin({ CALLS_PER_VISITOR_PER_DAY: '1' });
    await visitor.startCall();
    await api.db.query('UPDATE clinics SET expires_at = $1', ['2026-12-28T12:00:00+02:00']);
    const { body } = await visitor.request('POST', '/session');
    expect(body.clinicId).not.toBe(visitor.clinicId);
    expect(errorCode(await api.ai('PUT', randomUUID(), { clinicId: body.clinicId }))).toBe('visitor_limit_reached');
  });
});

describe('the end of a call', () => {
  const everythingElse = (call: TestCall) => [
    () => call.times({ doctorId: mona, when: WHEN }),
    () => call.search('أحمد', '01000000001'),
    () => call.proposeBooking(mona, TIME),
  ];

  it('closes 15 seconds after the deadline, except for a callback, the end and a repeated confirm', async () => {
    await begin();
    const call = await visitor.startCall();
    const done = await call.proposeBooking(mona, TIME);
    await call.confirm(done.body.proposalId);
    const open = await call.proposeBooking(mona, '2026-12-29T19:00:00+02:00');

    api.clock.forward(180 + 14);
    for (const send of everythingElse(call).slice(0, 2)) expect((await send()).status).toBe(200);
    api.clock.forward(1);
    for (const send of everythingElse(call)) expect(errorCode(await send())).toBe('call_ended');
    expect(errorCode(await call.confirm(open.body.proposalId))).toBe('call_ended');
    expect((await call.confirm(done.body.proposalId)).status).toBe(200);
    expect((await call.callback({})).status).toBe(201);
    expect((await call.end('time_limit')).status).toBe(200);

    expect(errorCode(await call.callback({}))).toBe('call_ended');
    expect((await call.confirm(done.body.proposalId)).status).toBe(200);
    expect(await api.count('appointments', `source = 'ai'`)).toBe(1);
  });

  it('keeps the first summary, transcript and timings, and a repeat returns them', async () => {
    await begin();
    const call = await visitor.startCall();
    api.clock.forward(61);
    const line = { speaker: 'caller', text: 'أيوه\u0000 😀', at: '2026-12-28T10:00:05Z', hearingMs: null, thinkingMs: null, speakingMs: null };
    const reply = { ...line, speaker: 'assistant', text: 'تمام', thinkingMs: 850 };
    const first = await call.end('completed', { summary: 'أول', transcript: [line, reply] });
    expect(first.body).toEqual({
      call: {
        id: call.id,
        startedAt: '2026-12-28T12:00:00+02:00',
        endedAt: '2026-12-28T12:01:01+02:00',
        durationSeconds: 61,
        state: 'ended',
        result: 'answered',
        summary: 'أول',
      },
      transcript: [{ ...line, text: 'أيوه 😀', at: '2026-12-28T12:00:05+02:00' }, { ...reply, at: '2026-12-28T12:00:05+02:00' }],
      callback: null,
      confirmations: [],
    });
    expect((await call.end('error', { summary: 'تاني' })).body).toEqual(first.body);
    expect((await visitor.get(`/calls/${call.id}`)).body).toEqual(first.body);
  });

  it('accepts the longest transcript, and refuses more', async () => {
    await begin();
    const call = await visitor.startCall();
    const line = { speaker: 'caller', text: 'م'.repeat(2000), at: TIME, hearingMs: null, thinkingMs: null, speakingMs: null };
    expect((await call.end('completed', { transcript: Array(301).fill(line) })).status).toBe(400);
    expect((await call.end('completed', { transcript: [{ ...line, text: `${line.text}م` }] })).status).toBe(400);
    expect((await call.end('completed', { summary: '😀'.repeat(1000), transcript: Array(300).fill(line) })).status).toBe(200);
  });

  it.each([
    ['completed', 'answered'],
    ['error', 'failed'],
    ['caller_left', 'abandoned'],
    ['silence', 'abandoned'],
    ['time_limit', 'abandoned'],
  ])('with reason %s and nothing done is %s', async (endReason, result) => {
    await begin();
    expect((await (await visitor.startCall()).end(endReason)).body.call.result).toBe(result);
  });

  it('works out the result from what is saved: emergency, handover, then the last confirmed proposal', async () => {
    await begin();
    const booking = await visitor.startCall();
    await booking.booked(mona, TIME);
    expect((await booking.end('error')).body.call.result).toBe('booked');

    const handover = await visitor.startCall();
    await handover.booked(mona, '2026-12-29T19:00:00+02:00');
    await handover.callback({ reason: 'angry' });
    expect((await handover.end()).body.call.result).toBe('handed_over');

    const emergency = await visitor.startCall();
    await emergency.booked(mona, '2026-12-29T20:00:00+02:00');
    await emergency.callback({ reason: 'emergency' });
    expect((await emergency.end()).body.call.result).toBe('emergency');

    // A proposal that was never confirmed is not a booking (R-6).
    const nothing = await visitor.startCall();
    await nothing.proposeBooking(mona, '2026-12-29T21:00:00+02:00');
    expect((await nothing.end()).body.call.result).toBe('answered');

    expect((await visitor.get('/stats')).body).toEqual({
      calls: 4,
      bookings: 3,
      handovers: 2,
      attendance: expect.any(Object),
      handoverReasons: [{ reason: 'angry', count: 1 }, { reason: 'emergency', count: 1 }],
    });
  });
});

describe('finding an appointment', () => {
  it('needs both the phone and the name, and never says which was wrong', async () => {
    await begin();
    const call = await visitor.startCall();
    // Seed: 01000000001 is Ahmed Samir, who had 09:30 today and has 11:00 on the 30th.
    const { body } = await call.search('احمد', '010 0000 0001');
    expect(body.appointments.map((found: { slot: { startsAt: string } }) => found.slot.startsAt)).toContain('2026-12-30T11:00:00+02:00');
    expect(body.appointments.map((found: { slot: { startsAt: string } }) => found.slot.startsAt)).not.toContain('2026-12-28T09:30:00+02:00');

    const wrongName = await call.search('سمير', '01000000001');
    const wrongPhone = await call.search('أحمد سمير', '01000000002');
    expect(wrongName.body).toEqual({ appointments: [] });
    expect(wrongPhone.body).toEqual(wrongName.body);
    expect(errorCode(await call.search('أحمد', '123'))).toBe('invalid_phone');
  });

  it('stops after three empty searches in one call', async () => {
    await begin();
    const call = await visitor.startCall();
    for (let index = 0; index < 3; index++) await call.search('سمير', '01000000001');
    const answer = await call.search('أحمد', '01000000001');
    expect([answer.status, errorCode(answer)]).toEqual([429, 'too_many_searches']);
    expect((await (await visitor.startCall()).search('أحمد', '01000000001')).status).toBe(200);
  });

  it('does not find appointments of another copy, or cancelled ones', async () => {
    await begin();
    const other = await api.visitor();
    const { body } = await other.book((await other.doctors()).mona, TIME, 'سيف نادر', '01555555555');
    const call = await visitor.startCall();
    expect((await call.search('سيف', '01555555555')).body.appointments).toEqual([]);
    const theirs = await other.startCall();
    expect((await theirs.search('سيف', '01555555555')).body.appointments).toHaveLength(1);
    await other.request('POST', `/appointments/${body.id}/cancel`);
    expect((await theirs.search('سيف', '01555555555')).body.appointments).toEqual([]);
  });
});

describe('handing over', () => {
  it('makes one callback, and a field left out keeps its value', async () => {
    await begin();
    const call = await visitor.startCall();
    const first = await call.callback({ name: ' منى  ', phone: '٠١٠١٢٣٤٥٦٧٨' });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ callId: call.id, name: 'منى', phone: '01012345678', status: 'new' });
    const second = await call.callback({ reason: 'angry', summary: '', name: null, phone: '02 3456' });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ ...first.body, reason: 'angry', summary: '' });
    expect((await visitor.get('/callbacks')).body.callbacks).toEqual([second.body]);
  });

  it.each([
    [{ name: 'x'.repeat(5000), phone: 'y'.repeat(5000) }],
    [{ name: '', phone: '' }],
    [{ name: null, phone: null }],
    [{ name: 'م', phone: '911' }],
    [{ summary: '😀'.repeat(5000) }],
  ])('is never refused for a bad detail (%#)', async (details) => {
    await begin();
    const { status, body } = await (await visitor.startCall()).callback({ reason: 'emergency', ...details });
    expect(status).toBe(201);
    expect([body.name, body.phone]).toEqual([null, null]);
    expect([...body.summary].length).toBeLessThanOrEqual(1000);
  });

  it('refuses only a broken request', async () => {
    await begin();
    const call = await visitor.startCall();
    for (const body of [{ reason: 'x' }, { reason: undefined }, { summary: undefined }, { summary: null }, { name: 5 }, { extra: 1 }]) {
      expect(errorCode(await call.callback(body))).toBe('validation_failed');
    }
  });

  it('goes up to emergency and never down, and rings again only the first time', async () => {
    await begin();
    const call = await visitor.startCall();
    const { body } = await call.callback({});
    const staff = (status: string) => visitor.request('PATCH', `/callbacks/${body.id}`, { status });
    const updates = async () => (await visitor.get('/updates')).body;
    expect(await updates()).toMatchObject({ newCallbacks: 1, openEmergencies: [] });

    await staff('done');
    expect((await call.callback({ reason: 'emergency' })).body).toMatchObject({ reason: 'emergency', status: 'new' });
    expect(await updates()).toMatchObject({ newCallbacks: 1, openEmergencies: [body.id] });

    await staff('called');
    expect((await call.callback({ reason: 'emergency' })).body.status).toBe('called');
    expect((await call.callback({ reason: 'other', summary: 'جديد' })).body).toMatchObject({
      reason: 'emergency', status: 'called', summary: 'جديد',
    });
    expect((await updates()).openEmergencies).toEqual([]);
  });
});

describe('finding times', () => {
  it('searches one doctor or a specialty, and changes nothing', async () => {
    await begin();
    const call = await visitor.startCall();
    const revision = await visitor.revision();
    expect((await call.times({ doctorId: mona, when: WHEN })).body.status).toBe('options');
    expect((await call.times({ specialty: 'pediatric', when: WHEN })).body.slots[0].doctorNameEn).toBe('Dr. Sara Nabil');
    expect(errorCode(await call.times({ specialty: 'surgery', when: WHEN }))).toBe('not_found');
    expect(errorCode(await call.times({ doctorId: randomUUID(), when: WHEN }))).toBe('not_found');
    expect(await visitor.revision()).toBe(revision);
  });

  it('gives back an ambiguous choice that can be sent as it is', async () => {
    await begin();
    const call = await visitor.startCall();
    const clock = { kind: 'clock', hour: 6, part: 'unspecified', relation: 'at' };
    const asked = await call.times({ doctorId: mona, when: { ...WHEN, day: { kind: 'weekday', weekday: 4, which: 'next' }, time: clock } });
    expect(asked.body).toMatchObject({ status: 'ambiguous', about: 'day' });
    const chosen = await call.times({ doctorId: mona, when: asked.body.options[1].when });
    expect(chosen.body).toMatchObject({ status: 'available', slots: [{ startsAt: '2027-01-07T18:00:00+02:00' }] });
  });

  it.each([
    [{ when: WHEN }],
    [{ specialty: 'general', doctorId: randomUUID(), when: WHEN }],
    [{ specialty: 'general', when: { ...WHEN, day: { kind: 'month_day', day: 31, month: 4 } } }],
    [{ specialty: 'general', when: { ...WHEN, day: { kind: 'next_week' } } }],
    [{ specialty: 'general', when: { ...WHEN, time: { kind: 'clock', hour: 5, minute: 0, minutePhrase: 'half', part: 'pm', relation: 'at' } } }],
    [{ specialty: 'general', when: { ...WHEN, said: '' } }],
  ])('refuses a wrong question (%#)', async (body) => {
    await begin();
    expect(errorCode(await (await visitor.startCall()).times(body))).toBe('validation_failed');
  });
});

it('answers call_not_found for a call that does not exist', async () => {
  await begin();
  const id = randomUUID();
  for (const answer of [
    await api.ai('POST', `${id}/availability`, { doctorId: mona, when: WHEN }),
    await api.ai('POST', `${id}/appointments/search`, { name: 'أحمد', phone: '01000000001' }),
    await api.ai('POST', `${id}/proposals`, { kind: 'cancel', callerTurn: 1, appointmentId: id }),
    await api.ai('POST', `${id}/proposals/${id}/confirm`, { callerTurn: 1, callerSaid: 'x' }),
    await api.ai('PUT', `${id}/callback`, { reason: 'other', summary: '' }),
    await api.ai('POST', `${id}/end`, { endReason: 'error', summary: '', transcript: [] }),
  ]) {
    expect([answer.status, errorCode(answer)]).toEqual([404, 'call_not_found']);
  }
});
