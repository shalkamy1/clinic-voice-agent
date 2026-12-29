import { randomUUID } from 'node:crypto';
import { errorCode, TestApi, type Body, type TestCall, type Visitor } from './support/api';

/** Section 7: propose, then confirm. */

const TIME = '2026-12-29T18:00:00+02:00';
const LATER = '2026-12-29T19:00:00+02:00';
let api: TestApi;
let visitor: Visitor;
let call: TestCall;
let mona: string;
let karim: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T12:00:00+02:00');
  visitor = await api.visitor();
  ({ mona, karim } = await visitor.doctors());
  call = await visitor.startCall();
});

const bookedByAi = () => api.count('appointments', `clinic_id = $1 AND source = 'ai' AND status = 'booked'`, [visitor.clinicId]);
const statusOf = async (id: string) =>
  (await api.db.query<{ status: string }>('SELECT status FROM proposals WHERE id = $1', [id])).rows[0]!.status;
const move = (appointmentId: string, startsAt: string, doctorId = mona) =>
  call.propose({ kind: 'reschedule', appointmentId, doctorId, startsAt });
const cancel = (appointmentId: string) => call.propose({ kind: 'cancel', appointmentId });

describe('proposing', () => {
  it('reads a booking back and books nothing', async () => {
    const { status, body } = await call.proposeBooking(mona, TIME, { patientPhone: '+20 129 876 5432' });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      kind: 'book',
      readBackAr:
        'هحجز لحضرتك عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 6:00 مساءً، باسم منال فؤاد، ورقم الموبايل 0 1 2 9 8 7 6 5 4 3 2. أأكد الحجز؟',
      readBackEn:
        'I will book you with Dr. Mona El-Sayed on Tuesday 29 December at 6:00 PM, for منال فؤاد, mobile number 0 1 2 9 8 7 6 5 4 3 2. Shall I confirm?',
      expiresAt: '2026-12-28T12:05:00+02:00',
    });
    expect(await bookedByAi()).toBe(0);
    // The time is not held.
    expect((await visitor.book(mona, TIME)).status).toBe(201);
  });

  it('reads a move and a cancellation back', async () => {
    const { id } = await call.booked(mona, TIME);
    expect((await move(id, '2026-12-30T17:00:00+02:00', karim)).body).toMatchObject({
      readBackAr:
        'هنقل ميعاد حضرتك من الثلاثاء 29 ديسمبر الساعة 6:00 مساءً إلى الأربعاء 30 ديسمبر الساعة 5:00 مساءً عند د. كريم عادل. أأكد التغيير؟',
      readBackEn:
        'I will move your appointment from Tuesday 29 December at 6:00 PM to Wednesday 30 December at 5:00 PM with Dr. Karim Adel. Shall I confirm?',
    });
    expect((await cancel(id)).body).toMatchObject({
      readBackAr: 'هلغي ميعاد حضرتك عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 6:00 مساءً. أأكد الإلغاء؟',
      readBackEn: 'I will cancel your appointment with Dr. Mona El-Sayed on Tuesday 29 December at 6:00 PM. Shall I confirm?',
    });
  });

  it('refuses a time that is not free, a wrong phone and an unknown doctor', async () => {
    const taken = await call.proposeBooking(mona, '2026-12-29T17:00:00+02:00');
    expect(taken.body.error).toMatchObject({ code: 'slot_unavailable', details: { reason: 'taken' } });
    expect(taken.body.error.details.alternatives.map((slot: Body) => slot.startsAt)).toEqual([
      '2026-12-29T17:30:00+02:00',
      '2026-12-29T18:00:00+02:00',
    ]);
    expect(errorCode(await call.proposeBooking(mona, TIME, { patientPhone: '0223456789' }))).toBe('invalid_phone');
    expect(errorCode(await call.proposeBooking(randomUUID(), TIME))).toBe('not_found');
    expect(errorCode(await call.proposeBooking(mona, TIME, { callerTurn: 0 }))).toBe('validation_failed');
  });

  it.each([
    ['a taken time', () => call.proposeBooking(mona, '2026-12-29T17:00:00+02:00')],
    ['a wrong phone', () => call.proposeBooking(mona, TIME, { patientPhone: '1' })],
    ['a broken body', () => call.propose({ kind: 'book' })],
    ['an unknown appointment', () => cancel(randomUUID())],
    ['a good one', () => call.proposeBooking(mona, LATER)],
  ])('closes the older proposal, also when the new one is for %s', async (_, next) => {
    const { body } = await call.proposeBooking(mona, TIME);
    await next();
    expect(errorCode(await call.confirm(body.proposalId))).toBe('proposal_closed');
    expect(await bookedByAi()).toBe(0);
  });

  it('touches only appointments this call found or booked (FR-APT-8)', async () => {
    const { body: theirs } = await visitor.book(mona, TIME, 'سيف نادر', '01555555555');
    for (const answer of [await cancel(theirs.id), await move(theirs.id, LATER)]) {
      expect([answer.status, errorCode(answer)]).toEqual([404, 'not_found']);
    }
    await call.search('سيف', '01555555555');
    expect((await cancel(theirs.id)).status).toBe(201);
    // What one call found opens nothing in another call.
    const next = await visitor.startCall();
    expect(errorCode(await next.propose({ kind: 'cancel', appointmentId: theirs.id }))).toBe('not_found');
  });

  it('refuses the same time, a cancelled appointment and one that has started', async () => {
    const { id } = await call.booked(mona, TIME);
    expect(errorCode(await move(id, '2026-12-29T16:00:00Z'))).toBe('same_slot');
    await visitor.request('POST', `/appointments/${id}/cancel`);
    expect(errorCode(await cancel(id))).toBe('appointment_cancelled');

    const { id: soon } = await call.booked(mona, '2026-12-28T12:30:00+02:00');
    await api.db.query('UPDATE calls SET deadline_at = $1 WHERE id = $2', ['2026-12-28T13:00:00+02:00', call.id]);
    api.clock.set('2026-12-28T12:30:00+02:00');
    expect(errorCode(await move(soon, TIME))).toBe('appointment_in_past');
    expect(errorCode(await cancel(soon))).toBe('appointment_in_past');
  });
});

describe('confirming', () => {
  it('saves the booking, and a repeat returns it as it is now without writing', async () => {
    const { body: proposal } = await call.proposeBooking(mona, TIME);
    const { status, body } = await call.confirm(proposal.proposalId);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      kind: 'book',
      labelAr: 'الثلاثاء 29 ديسمبر الساعة 6:00 مساءً',
      appointment: { doctorId: mona, startsAt: TIME, patientName: 'منال فؤاد', patientPhone: '01298765432', status: 'booked', source: 'ai' },
    });
    const { rows } = await api.db.query('SELECT caller_said FROM proposals WHERE id = $1', [proposal.proposalId]);
    expect(rows).toEqual([{ caller_said: 'أيوه' }]);

    await call.end();
    await visitor.request('PATCH', `/appointments/${body.appointment.id}`, { startsAt: LATER });
    const revision = await visitor.revision();
    const again = await call.confirm(proposal.proposalId, 1);
    expect(again.body.appointment).toEqual({ ...body.appointment, startsAt: LATER, endsAt: '2026-12-29T19:30:00+02:00' });
    expect(await visitor.revision()).toBe(revision);
    expect(await bookedByAi()).toBe(1);
  });

  it('needs a caller message after the read-back (R-5)', async () => {
    const { body } = await call.proposeBooking(mona, TIME, { callerTurn: 4 });
    for (const turn of [1, 4]) expect(errorCode(await call.confirm(body.proposalId, turn))).toBe('confirm_needs_new_turn');
    expect(await bookedByAi()).toBe(0);
    expect((await call.confirm(body.proposalId, 5)).status).toBe(200);
  });

  it('expires after five minutes', async () => {
    await api.db.query('UPDATE calls SET deadline_at = $1 WHERE id = $2', ['2026-12-28T13:00:00+02:00', call.id]);
    const { body } = await call.proposeBooking(mona, TIME);
    api.clock.forward(299);
    expect(errorCode(await call.confirm(body.proposalId, 1))).toBe('confirm_needs_new_turn');
    api.clock.forward(1);
    // Named before the turn.
    expect(errorCode(await call.confirm(body.proposalId, 1))).toBe('proposal_expired');
  });

  it('moves and cancels, and keeps the ID', async () => {
    const { id } = await call.booked(mona, TIME);
    const moved = await call.confirm((await move(id, '2026-12-30T17:00:00+02:00', karim)).body.proposalId);
    expect(moved.body).toMatchObject({ kind: 'reschedule', appointment: { id, doctorId: karim, startsAt: '2026-12-30T17:00:00+02:00' } });
    const cancelled = await call.confirm((await cancel(id)).body.proposalId);
    expect(cancelled.body).toMatchObject({ kind: 'cancel', appointment: { id, status: 'cancelled' } });
    expect(await bookedByAi()).toBe(0);
  });

  it('fails when someone else took the time, and stays failed when it is free again', async () => {
    const { body } = await call.proposeBooking(mona, TIME);
    const { body: other } = await visitor.book(mona, TIME);
    const first = await call.confirm(body.proposalId);
    expect(first.body.error).toMatchObject({ code: 'slot_unavailable', details: { reason: 'taken' } });
    expect(await statusOf(body.proposalId)).toBe('failed');

    await visitor.request('POST', `/appointments/${other.id}/cancel`);
    const second = await call.confirm(body.proposalId);
    expect(second.body.error).toMatchObject({ code: 'slot_unavailable', details: { reason: 'taken' } });
    expect(second.body.error.details.alternatives.map((slot: Body) => slot.startsAt)).toContain(TIME);
    expect(await bookedByAi()).toBe(0);
  });

  it('checks the settings again: a holiday added after the read-back stops the booking', async () => {
    const { body } = await call.proposeBooking(mona, TIME);
    await visitor.request('PUT', '/settings/holidays', { holidays: [{ date: '2026-12-29', nameAr: 'إجازة', nameEn: 'Holiday' }] });
    expect((await call.confirm(body.proposalId)).body.error.details.reason).toBe('holiday');
  });

  it('refuses when staff changed the appointment after the read-back', async () => {
    const { id } = await call.booked(mona, TIME);
    const change = (body: object) => visitor.request('PATCH', `/appointments/${id}`, body);

    const first = await cancel(id);
    await change({ startsAt: LATER });
    expect(errorCode(await call.confirm(first.body.proposalId))).toBe('appointment_changed');

    const second = await move(id, TIME);
    await visitor.request('POST', `/appointments/${id}/cancel`);
    expect(errorCode(await call.confirm(second.body.proposalId))).toBe('appointment_changed');
  });

  it('refuses when the appointment has started since', async () => {
    const { id } = await call.booked(mona, '2026-12-28T12:30:00+02:00');
    api.clock.set('2026-12-28T12:28:00+02:00');
    await api.db.query('UPDATE calls SET deadline_at = $1 WHERE id = $2', ['2026-12-28T13:00:00+02:00', call.id]);
    const { body } = await cancel(id);
    api.clock.set('2026-12-28T12:30:00+02:00');
    expect(errorCode(await call.confirm(body.proposalId))).toBe('appointment_in_past');
  });

  it('is not_found for a proposal of another call', async () => {
    const { body } = await call.proposeBooking(mona, TIME);
    const other = await visitor.startCall();
    expect(errorCode(await other.confirm(body.proposalId))).toBe('not_found');
  });
});

it('books nothing more after an emergency (R-3)', async () => {
  const { body: pending } = await call.proposeBooking(mona, TIME);
  await call.callback({ reason: 'emergency' });
  expect(await statusOf(pending.proposalId)).toBe('superseded');
  expect(errorCode(await call.confirm(pending.proposalId))).toBe('emergency_call');
  expect(errorCode(await call.proposeBooking(mona, LATER))).toBe('emergency_call');
  // A later, milder reason does not open it again.
  await call.callback({ reason: 'other' });
  expect(errorCode(await call.proposeBooking(mona, LATER))).toBe('emergency_call');
  expect(await bookedByAi()).toBe(0);
});

describe('the messages on the screen (FR-MSG-1)', () => {
  it('has one for each appointment, from its last confirmed proposal', async () => {
    const first = await call.booked(mona, TIME, { patientName: 'طفل أول' });
    api.clock.forward(1);
    const second = await call.booked(mona, LATER, { patientName: 'طفل تاني' });
    api.clock.forward(1);
    const third = await call.booked(mona, '2026-12-29T20:00:00+02:00');
    api.clock.forward(1);
    await call.confirm((await move(first.id, '2026-12-30T18:00:00+02:00')).body.proposalId);
    api.clock.forward(1);
    await call.confirm((await cancel(third.id)).body.proposalId);
    expect((await visitor.get(`/calls/${call.id}`)).body.confirmations).toEqual([]);

    const { body } = await call.end();
    expect(body.call.result).toBe('cancelled');
    const clinicAr = 'عيادة سنان التجريبية';
    const clinicEn = 'Senan Demo Dental Clinic';
    expect(body.confirmations).toEqual([
      {
        appointmentId: second.id,
        textAr: `تم تأكيد حجزك في ${clinicAr} عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 7:00 مساءً.`,
        textEn: `Your appointment at ${clinicEn} with Dr. Mona El-Sayed is booked for Tuesday 29 December at 7:00 PM.`,
      },
      {
        appointmentId: first.id,
        textAr: `تم نقل ميعادك في ${clinicAr} عند د. منى السيد إلى الأربعاء 30 ديسمبر الساعة 6:00 مساءً.`,
        textEn: `Your appointment at ${clinicEn} with Dr. Mona El-Sayed was moved to Wednesday 30 December at 6:00 PM.`,
      },
      {
        appointmentId: third.id,
        textAr: `تم إلغاء ميعادك في ${clinicAr} عند د. منى السيد الثلاثاء 29 ديسمبر الساعة 8:00 مساءً.`,
        textEn: `Your appointment at ${clinicEn} with Dr. Mona El-Sayed on Tuesday 29 December at 8:00 PM was cancelled.`,
      },
    ]);

    // Staff cancel one later: it no longer has a message.
    await visitor.request('POST', `/appointments/${second.id}/cancel`);
    expect((await visitor.get(`/calls/${call.id}`)).body.confirmations.map((row: Body) => row.appointmentId)).toEqual([first.id, third.id]);
  });
});
