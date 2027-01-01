import { errorCode, TestApi, type Body, type Visitor } from './support/api';

let api: TestApi;
let visitor: Visitor;
let mona: string;
let karim: string;
let sara: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  api.clock.set('2026-12-28T12:00:00+02:00');
  visitor = await api.visitor();
  ({ mona, karim, sara } = await visitor.doctors());
});

const starts = (body: Body): string[] => body.slots.map((slot: Body) => (slot.startsAt as string).slice(11, 16));

describe('the schedule of a day', () => {
  it('shows active doctors by position with their hours and booked appointments', async () => {
    const { body } = await visitor.get('/schedule?date=2026-12-29');
    expect(body.holiday).toBeNull();
    expect(body.doctors.map((row: Body) => row.doctor.id)).toEqual([mona, karim, sara]);
    expect(body.doctors[0].hours).toEqual([{ start: '09:00', end: '14:00' }, { start: '17:00', end: '22:00' }]);
    expect(body.doctors[0].appointments.map((row: Body) => row.startsAt)).toEqual([
      '2026-12-29T09:30:00+02:00',
      '2026-12-29T11:00:00+02:00',
      '2026-12-29T17:00:00+02:00',
    ]);
    expect(body.doctors[1]).toMatchObject({ hours: [], appointments: [] });
  });

  it('has no hours on a holiday', async () => {
    const { body } = await visitor.get('/schedule?date=2027-01-09');
    expect(body.holiday.nameEn).toBe('Demo holiday');
    expect(body.doctors.every((row: Body) => row.hours.length === 0)).toBe(true);
  });

  it('leaves out cancelled appointments, and shows an inactive doctor only on days with one', async () => {
    const booked = (await visitor.get('/schedule?date=2026-12-28')).body.doctors[1].appointments as Body[];
    // Karim's future appointments must go first. The one at 16:30 has started by then.
    api.clock.set('2026-12-28T17:00:00+02:00');
    const wednesday = (await visitor.get('/schedule?date=2026-12-30')).body.doctors[1].appointments as Body[];
    for (const { id } of [booked[1], ...wednesday]) await visitor.request('POST', `/appointments/${id}/cancel`);
    expect((await visitor.request('PATCH', `/settings/doctors/${karim}`, { active: false })).status).toBe(200);

    const today = (await visitor.get('/schedule?date=2026-12-28')).body.doctors as Body[];
    expect(today.find((row) => row.doctor.id === karim).appointments).toHaveLength(1);
    const later = (await visitor.get('/schedule?date=2026-12-30')).body.doctors as Body[];
    expect(later.map((row) => row.doctor.id)).toEqual([mona, sara]);
  });

  it.each(['', '?date=', '?date=2026-02-30', '?date=today', '?date=2026-12-29&date=2026-12-30'])(
    'refuses "%s"',
    async (query) => {
      expect(errorCode(await visitor.get(`/schedule${query}`))).toBe('validation_failed');
    },
  );

  it('answers for dates at both ends of the calendar', async () => {
    expect((await visitor.get('/schedule?date=0001-01-01')).status).toBe(200);
    expect((await visitor.get('/schedule?date=9999-12-31')).status).toBe(200);
  });
});

describe('free times', () => {
  const free = (doctorId: string, date: string, more = '') =>
    visitor.get(`/availability?doctorId=${doctorId}&date=${date}${more}`);

  it('lists every free start and nothing that has passed or is taken', async () => {
    const { body } = await free(mona, '2026-12-28');
    expect(body.reason).toBeNull();
    expect(starts(body)).toEqual([
      '12:30', '13:00', '13:30', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30',
    ]);
    expect(body.slots[0]).toEqual({
      doctorId: mona,
      doctorNameAr: 'د. منى السيد',
      doctorNameEn: 'Dr. Mona El-Sayed',
      startsAt: '2026-12-28T12:30:00+02:00',
      endsAt: '2026-12-28T13:00:00+02:00',
      labelAr: 'الاثنين 28 ديسمبر الساعة 12:30 ظهرًا',
      labelEn: 'Monday 28 December at 12:30 PM',
    });
  });

  it('counts the time of the edited appointment as free', async () => {
    const { body } = await visitor.get('/schedule?date=2026-12-28');
    const { id } = body.doctors[0].appointments[2];
    expect(starts((await free(mona, '2026-12-28', `&ignoreAppointmentId=${id}`)).body)).toContain('17:00');
  });

  it.each([
    ['past', '2026-12-27'],
    ['too_far', '2027-02-27'],
    ['holiday', '2027-01-09'],
    ['doctor_off', '2027-01-01'],
  ])('says %s for %s', async (reason, date) => {
    expect((await free(mona, date)).body).toEqual({ slots: [], reason });
  });

  it('says outside_hours when no appointment fits the hours, taken when all are booked, past when they are over', async () => {
    const hours = (end: string) =>
      visitor.request('PUT', `/settings/doctors/${sara}/hours`, { hours: [{ weekday: 0, start: '10:00', end }] });
    await hours('10:10');
    expect((await free(sara, '2027-01-03')).body.reason).toBe('outside_hours');
    await hours('10:20');
    await visitor.book(sara, '2027-01-03T10:00:00+02:00');
    expect((await free(sara, '2027-01-03')).body.reason).toBe('taken');
    api.clock.set('2026-12-28T21:45:00+02:00');
    expect((await free(mona, '2026-12-28')).body.reason).toBe('past');
  });

  it('is not_found for an unknown or inactive doctor, and for a doctor of another copy', async () => {
    const other = await (await api.visitor()).doctors();
    expect(errorCode(await free(other.mona, '2026-12-29'))).toBe('not_found');
    expect(errorCode(await free('00000000-0000-4000-8000-000000000000', '2026-12-29'))).toBe('not_found');
    expect(errorCode(await free('1', '2026-12-29'))).toBe('validation_failed');
  });
});

describe('adding an appointment', () => {
  it('saves it with the cleaned name and phone', async () => {
    const { status, body } = await visitor.book(mona, '2026-12-29T16:00:00Z', '  علي حسين ', '+20 111 234 5678');
    expect(status).toBe(201);
    expect(body).toMatchObject({
      patientName: 'علي حسين',
      patientPhone: '01112345678',
      startsAt: '2026-12-29T18:00:00+02:00',
      endsAt: '2026-12-29T18:30:00+02:00',
      status: 'booked',
      source: 'dashboard',
    });
  });

  it.each([
    ['past', '2026-12-28T12:00:00+02:00'],
    ['too_far', '2027-02-27T18:00:00+02:00'],
    ['holiday', '2027-01-09T18:00:00+02:00'],
    ['doctor_off', '2027-01-01T18:00:00+02:00'],
    ['outside_hours', '2026-12-29T15:00:00+02:00'],
    ['outside_hours', '2026-12-29T13:45:00+02:00'],
    ['not_a_start_time', '2026-12-29T18:10:00+02:00'],
    ['not_a_start_time', '2026-12-29T18:00:30+02:00'],
    ['taken', '2026-12-29T17:00:00+02:00'],
  ])('refuses %s: %s', async (reason, startsAt) => {
    const before = await visitor.revision();
    const answer = await visitor.book(mona, startsAt);
    expect(errorCode(answer)).toBe('slot_unavailable');
    expect(answer.body.error.details.reason).toBe(reason);
    expect(answer.body.error.details.alternatives).toHaveLength(2);
    expect(await visitor.revision()).toBe(before);
  });

  it('refuses the second of two identical requests', async () => {
    expect((await visitor.book(mona, '2026-12-29T18:00:00+02:00')).status).toBe(201);
    expect(errorCode(await visitor.book(mona, '2026-12-29T18:00:00+02:00'))).toBe('slot_unavailable');
  });

  it('refuses wrong bodies and names the field', async () => {
    const good = {
      doctorId: mona,
      startsAt: '2026-12-29T18:00:00+02:00',
      patientName: 'علي حسين',
      patientPhone: '01112345678',
    };
    const wrong: [object, string][] = [
      [{ patientName: ' ع ' }, 'patientName'],
      [{ patientName: 'ع'.repeat(81) }, 'patientName'],
      [{ patientName: 5 }, 'patientName'],
      [{ startsAt: '2026-12-29T18:00:00' }, 'startsAt'],
      [{ doctorId: 'mona' }, 'doctorId'],
      [{ source: 'ai' }, 'source'],
      [{ patientPhone: '0'.repeat(31) }, 'patientPhone'],
    ];
    for (const [change, path] of wrong) {
      const answer = await visitor.request('POST', '/appointments', { ...good, ...change });
      expect([errorCode(answer), answer.body.error.details.fields[0].path]).toEqual(['validation_failed', path]);
    }
    expect(errorCode(await visitor.request('POST', '/appointments', { ...good, patientPhone: '0223456789' }))).toBe(
      'invalid_phone',
    );
    // 80 characters that need two UTF-16 units each.
    expect((await visitor.request('POST', '/appointments', { ...good, patientName: '𞤀'.repeat(80) })).status).toBe(201);
  });
});

describe('changing an appointment', () => {
  let id: string;
  const patch = (body: object) => visitor.request('PATCH', `/appointments/${id}`, body);
  beforeEach(async () => {
    id = (await visitor.book(mona, '2026-12-29T18:00:00+02:00')).body.id as string;
  });

  it('keeps the ID and works out the end again', async () => {
    const { body } = await patch({ doctorId: sara, startsAt: '2026-12-29T14:00:00+02:00' });
    expect(body).toMatchObject({ id, doctorId: sara, doctorNameEn: 'Dr. Sara Nabil', endsAt: '2026-12-29T14:20:00+02:00' });
  });

  it('is not blocked by its own old time', async () => {
    await visitor.request('PATCH', `/settings/doctors/${mona}`, { appointmentMinutes: 45 });
    // 17:45 to 18:30 overlaps only the old 18:00 of this appointment. 17:00 is taken until 17:30.
    expect((await patch({ startsAt: '2026-12-29T17:45:00+02:00' })).body.endsAt).toBe('2026-12-29T18:30:00+02:00');
  });

  it('does not offer the time it already has', async () => {
    const answer = await patch({ startsAt: '2026-12-29T17:00:00+02:00' });
    expect(answer.body.error.details.reason).toBe('taken');
    expect(answer.body.error.details.alternatives.map((slot: Body) => slot.startsAt)).toEqual([
      '2026-12-29T17:30:00+02:00',
      '2026-12-29T18:30:00+02:00',
    ]);
  });

  it('corrects a name without checking the time, also when hours changed or it has started', async () => {
    await visitor.request('PUT', `/settings/doctors/${mona}/hours`, { hours: [] });
    api.clock.set('2026-12-29T11:00:00+02:00');
    await api.db.query(`UPDATE appointments SET starts_at = starts_at - interval '8 hours', ends_at = ends_at - interval '8 hours' WHERE id = $1`, [id]);
    expect((await patch({ patientName: 'علي حسن' })).body.patientName).toBe('علي حسن');
    expect((await patch({ patientPhone: '01500000000', startsAt: '2026-12-29T10:00:00+02:00' })).status).toBe(200);
    expect(errorCode(await patch({ startsAt: '2026-12-29T19:00:00+02:00' }))).toBe('appointment_in_past');
    expect(errorCode(await visitor.request('POST', `/appointments/${id}/cancel`))).toBe('appointment_in_past');
  });

  it('refuses an empty change, a cancelled appointment and one of another copy', async () => {
    expect(errorCode(await patch({}))).toBe('validation_failed');
    const other = await api.visitor();
    expect(errorCode(await other.request('PATCH', `/appointments/${id}`, { patientName: 'سارق' }))).toBe('not_found');
    expect(errorCode(await other.request('POST', `/appointments/${id}/cancel`))).toBe('not_found');
    await visitor.request('POST', `/appointments/${id}/cancel`);
    expect(errorCode(await patch({ patientName: 'علي حسن' }))).toBe('appointment_cancelled');
  });

  it('frees the time when cancelled, and a repeat changes nothing', async () => {
    const first = await visitor.request('POST', `/appointments/${id}/cancel`);
    expect([first.status, first.body.status]).toEqual([200, 'cancelled']);
    const revision = await visitor.revision();
    expect((await visitor.request('POST', `/appointments/${id}/cancel`)).body).toEqual(first.body);
    expect(await visitor.revision()).toBe(revision);
    expect((await visitor.book(mona, '2026-12-29T18:00:00+02:00')).status).toBe(201);
  });
});

it('raises the revision on every write and on no read', async () => {
  const before = await visitor.revision();
  await visitor.get('/settings');
  await visitor.get('/schedule?date=2026-12-29');
  expect(await visitor.revision()).toBe(before);
  await visitor.book(mona, '2026-12-29T18:00:00+02:00');
  expect(await visitor.revision()).toBe(before + 1);
});

describe('calls and callbacks on the dashboard', () => {
  it('lists emergencies first, then new, called and done, newest first', async () => {
    const make = async (reason: string, status?: string): Promise<string> => {
      api.clock.forward(60);
      const call = await visitor.startCall();
      const { body } = await call.callback({ reason });
      if (status) await visitor.request('PATCH', `/callbacks/${body.id}`, { status });
      return body.id as string;
    };
    const doneEmergency = await make('emergency', 'done');
    const calledEmergency = await make('emergency', 'called');
    const called = await make('angry', 'called');
    const oldNew = await make('other');
    const newEmergency = await make('emergency');
    const done = await make('other', 'done');
    const latestNew = await make('caller_asked');

    const { body } = await visitor.get('/callbacks');
    expect(body.callbacks.map((row: Body) => row.id)).toEqual([
      newEmergency, calledEmergency, latestNew, oldNew, called, done, doneEmergency,
    ]);
    expect((await visitor.get('/updates')).body).toMatchObject({ newCallbacks: 3, openEmergencies: [newEmergency] });
    expect((await visitor.get('/stats')).body).toEqual({
      calls: 7,
      bookings: 0,
      handovers: 7,
      attendance: expect.any(Object),
      handoverReasons: [
        { reason: 'emergency', count: 3 },
        { reason: 'other', count: 2 },
        { reason: 'angry', count: 1 },
        { reason: 'caller_asked', count: 1 },
      ],
    });
  });

  it('shows calls newest first with their state, and hides those of another copy', async () => {
    const first = await visitor.startCall();
    api.clock.forward(30);
    const second = await visitor.startCall();
    api.clock.forward(100.4);
    await second.end();
    const states = async () =>
      (await visitor.get('/calls')).body.calls.map((call: Body) => [call.id, call.state, call.durationSeconds]);
    expect(await states()).toEqual([[second.id, 'ended', 100], [first.id, 'in_progress', null]]);
    api.clock.set('2026-12-28T12:03:59+02:00');
    expect((await states())[1]).toEqual([first.id, 'in_progress', null]);
    api.clock.forward(1);
    expect((await states())[1]).toEqual([first.id, 'lost', null]);

    const other = await api.visitor();
    expect(errorCode(await other.get(`/calls/${first.id}`))).toBe('not_found');
    expect((await other.get('/calls')).body.calls).toEqual([]);
  });

  it('keeps callbacks of another copy out of reach', async () => {
    const { body } = await (await visitor.startCall()).callback({});
    const other = await api.visitor();
    expect(errorCode(await other.request('PATCH', `/callbacks/${body.id}`, { status: 'done' }))).toBe('not_found');
    expect(errorCode(await visitor.request('PATCH', `/callbacks/${body.id}`, { status: 'lost' }))).toBe(
      'validation_failed',
    );
  });
});
