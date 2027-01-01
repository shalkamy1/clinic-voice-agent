import { randomUUID } from 'node:crypto';
import { errorCode, SESSION_SECRET, TestApi } from './support/api';
import { newVisitor, readVisitor } from '../src/session/visitor';

let api: TestApi;
beforeEach(async () => {
  api = await TestApi.start({ MAX_LIVE_CLINICS: '3' });
});
afterEach(() => api.stop());

describe('the visitor cookie', () => {
  it('is signed, hidden from scripts and lasts 30 days', async () => {
    const { headers } = await api.request('POST', '/v1/session');
    expect(headers.get('set-cookie')).toMatch(
      /^cvr_visitor=[0-9a-f-]{36}\.[\w-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/,
    );
    expect(newVisitor(SESSION_SECRET, true).setCookie).toMatch(/; Secure$/);
  });

  it('is refused when it was changed or signed with another secret', async () => {
    const { cookie } = await api.visitor();
    const [visitorId, signature] = cookie.split('=')[1]!.split('.') as [string, string];
    const forged = [
      undefined,
      '',
      `cvr_visitor=${visitorId}`,
      `cvr_visitor=${visitorId}.`,
      `cvr_visitor=${randomUUID()}.${signature}`,
      newVisitor('another-secret-another-secret-another', false).setCookie.split(';')[0]!,
    ];
    for (const value of forged) {
      expect(readVisitor(value, SESSION_SECRET)).toBeNull();
      const answer = await api.request('GET', '/v1/session', { headers: value ? { Cookie: value } : {} });
      expect([answer.status, errorCode(answer)]).toEqual([401, 'no_session']);
    }
    expect(readVisitor(`other=1; cvr_visitor=bad; ${cookie}`, SESSION_SECRET)).toBe(visitorId);
  });
});

describe('starting a session', () => {
  it('makes one copy with 201, then returns it with 200', async () => {
    const first = await api.request('POST', '/v1/session');
    expect(first.status).toBe(201);
    expect(first.body).toEqual({
      clinicId: expect.any(String) as string,
      role: 'manager',
      clinicNameAr: 'عيادة سنان التجريبية',
      clinicNameEn: 'Senan Demo Dental Clinic',
      now: '2026-12-28T12:00:00+02:00',
      expiresAt: '2026-12-29T12:00:00+02:00',
    });
    const headers = { Cookie: first.headers.get('set-cookie')!.split(';')[0]! };
    const second = await api.request('POST', '/v1/session', { headers });
    expect(second.status).toBe(200);
    expect(second.body.clinicId).toBe(first.body.clinicId);
    expect(second.headers.get('set-cookie')).toBeNull();
  });

  it('makes one copy when many starts come at the same moment', async () => {
    const headers = { Cookie: newVisitor(SESSION_SECRET, false).setCookie.split(';')[0]! };
    const answers = await Promise.all(
      Array.from({ length: 20 }, () => api.request('POST', '/v1/session', { headers })),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([...Array<number>(19).fill(200), 201]);
    expect(new Set(answers.map((answer) => answer.body.clinicId as string)).size).toBe(1);
    expect(await api.count('clinics')).toBe(1);
    expect(await api.count('doctors')).toBe(3);
  });

  it('stops at the limit of live copies, also when starts are parallel', async () => {
    const answers = await Promise.all(Array.from({ length: 8 }, () => api.request('POST', '/v1/session')));
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(3);
    const refused = answers.filter((answer) => answer.status === 503);
    expect(refused.map(errorCode)).toEqual(Array(5).fill('demo_full'));
    expect(refused[0]!.headers.get('set-cookie')).toBeNull();
    // Ended copies make room.
    api.clock.forward(24 * 3600);
    expect((await api.request('POST', '/v1/session')).status).toBe(201);
    expect(await api.count('clinics')).toBe(1);
  });
});

describe('the end after 24 hours', () => {
  it('stops every read and write at that moment, then deletes everything', async () => {
    const visitor = await api.visitor();
    const { mona } = await visitor.doctors();
    const call = await visitor.startCall();
    await call.booked(mona, '2026-12-29T18:00:00+02:00');
    await call.callback({});
    await call.end('completed', {
      transcript: [
        { speaker: 'caller', text: 'سر', at: '2026-12-28T12:00:01+02:00', hearingMs: null, thinkingMs: null, speakingMs: null },
      ],
    });

    api.clock.forward(24 * 3600 - 1);
    expect((await visitor.get('/session')).status).toBe(200);
    api.clock.forward(1);
    for (const answer of [
      await visitor.get('/session'),
      await visitor.get('/calls'),
      await visitor.book(mona, '2026-12-30T18:00:00+02:00'),
      await visitor.request('PUT', '/session/role', { role: 'manager' }),
    ]) {
      expect([answer.status, errorCode(answer)]).toEqual([401, 'session_expired']);
    }
    expect(errorCode(await api.ai('PUT', randomUUID(), { clinicId: visitor.clinicId }))).toBe('clinic_not_found');
    expect(errorCode(await call.end())).toBe('call_not_found');

    await api.cleanUp();
    for (const table of [
      'clinics', 'doctors', 'working_hours', 'holidays', 'prices', 'insurers',
      'calls', 'appointments', 'proposals', 'callbacks', 'patients', 'patient_notes', 'patient_accounts',
    ]) {
      expect([table, await api.count(table)]).toEqual([table, 0]);
    }
    expect(errorCode(await visitor.get('/session'))).toBe('session_expired');
  });

  it('gives the same visitor a new copy, and forgets call counts of past days only', async () => {
    const visitor = await api.visitor();
    await visitor.startCall();
    await api.cleanUp();
    expect(await api.count('call_usage')).toBe(1);
    api.clock.forward(24 * 3600);
    const again = await visitor.request('POST', '/session');
    expect(again.status).toBe(201);
    expect(again.body.clinicId).not.toBe(visitor.clinicId);
    await api.cleanUp();
    expect(await api.count('call_usage')).toBe(0);
    expect(await api.count('clinics')).toBe(1);
  });
});

it('switches between the roles in both directions, and keeps the role in the database', async () => {
  const visitor = await api.visitor();
  expect((await visitor.request('PUT', '/session/role', { role: 'receptionist' })).body.role).toBe('receptionist');
  expect((await visitor.get('/session')).body.role).toBe('receptionist');
  expect(errorCode(await visitor.request('PUT', '/settings/prices', { prices: [] }))).toBe('manager_only');
  expect((await visitor.request('PUT', '/session/role', { role: 'manager' })).body.role).toBe('manager');
  expect((await visitor.request('PUT', '/session/role', { role: 'admin' })).status).toBe(400);
});

it('fills a new copy with the seed of section 11 and no calls', async () => {
  const visitor = await api.visitor();
  const { rows } = await api.db.query<{ line: string }>(
    `SELECT concat_ws(' ', to_char(a.starts_at AT TIME ZONE 'Africa/Cairo', 'MM-DD HH24:MI'), d.position,
                      a.patient_name, right(a.patient_phone, 2), a.attendance) AS line
     FROM appointments a JOIN doctors d ON d.id = a.doctor_id
     ORDER BY a.starts_at::date, d.position, a.starts_at`,
  );
  expect(rows).toHaveLength(39);
  const past = rows.slice(0, 17).map((row) => row.line);
  expect(past.slice(0, 7)).toEqual([
    '12-24 09:30 1 كمال فتحي 15 missed',
    '12-24 11:00 1 هالة فؤاد 13 attended',
    '12-24 17:00 1 آدم كريم 13 attended',
    '12-24 12:20 3 ليان كريم 13 attended',
    '12-24 13:20 3 نهى رمزي 16 attended',
    '12-24 15:20 3 نهى رمزي السيد 16 attended',
    '12-26 09:30 1 أحمد سمير 01 attended',
  ]);
  expect(past.filter((line) => !line.endsWith(' attended'))).toEqual([past[0], past[16]]);
  expect(rows.slice(17, 30).map((row) => row.line)).toEqual([
    '12-28 09:30 1 أحمد سمير 01',
    '12-28 11:00 1 فاطمة حسن 02',
    '12-28 17:00 1 محمود علي 03',
    '12-28 16:30 2 نورا إبراهيم 04',
    '12-28 18:00 2 يوسف خالد 05',
    '12-29 09:30 1 هدى مصطفى 06',
    '12-29 11:00 1 عمر فاروق 07',
    '12-29 17:00 1 سلمى طارق 08',
    '12-29 12:20 3 حسن عبد الله 09',
    '12-29 13:20 3 ليلى أشرف 10',
    '12-29 15:20 3 مروان سعيد 11',
    '12-30 09:30 1 دينا وائل 12',
    '12-30 11:00 1 أحمد سمير 01',
  ]);

  const { body } = await visitor.get('/settings');
  expect(body.holidays).toEqual([{ date: '2027-01-09', nameAr: 'إجازة تجريبية', nameEn: 'Demo holiday' }]);
  expect(body.prices.map((price: { priceEgp: number }) => price.priceEgp)).toEqual([300, 600, 800, 2000, 500, 400]);
  expect(body.insurers).toHaveLength(2);
  expect(body.openingHours.filter((range: { weekday: number }) => range.weekday === 1)).toEqual([
    { weekday: 1, start: '09:00', end: '14:00' },
    { weekday: 1, start: '16:00', end: '22:00' },
  ]);
  expect((await visitor.get('/calls')).body).toEqual({ calls: [] });
  expect((await visitor.get('/callbacks')).body).toEqual({ callbacks: [] });
  expect((await visitor.get('/stats')).body).toEqual({ calls: 0, bookings: 0, handovers: 0, handoverReasons: [], attendance: { attended: 15, missed: 1, notMarked: 3 } });
});

it('moves the seed holiday off a Friday', async () => {
  api.clock.set('2026-12-27T12:00:00+02:00');
  const { body } = await (await api.visitor()).get('/settings');
  expect(body.holidays[0].date).toBe('2027-01-09');
});
