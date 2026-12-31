import { Client } from 'pg';
import { errorCode, TestApi, type TestCall, type Visitor } from './support/api';

/** FR-APT-6: two callers cannot book the same time, even at the same moment. */

const TIME = '2026-12-29T18:00:00+02:00';
let api: TestApi;
let visitor: Visitor;
let mona: string;

beforeAll(async () => {
  api = await TestApi.start();
});
afterAll(() => api.stop());
beforeEach(async () => {
  visitor = await api.visitor();
  ({ mona } = await visitor.doctors());
});

const saved = (): Promise<number> =>
  api.count('appointments', `doctor_id = $1 AND starts_at = $2 AND status = 'booked'`, [mona, TIME]);

it('saves one of 50 parallel bookings for the same time', async () => {
  const answers = await Promise.all(Array.from({ length: 50 }, () => visitor.book(mona, TIME)));

  expect(answers.filter((answer) => answer.status === 201)).toHaveLength(1);
  const refused = answers.filter((answer) => answer.status !== 201);
  expect(new Set(refused.map(errorCode))).toEqual(new Set(['slot_unavailable']));
  for (const { body } of refused) {
    expect(body.error.details.reason).toBe('taken');
    expect(body.error.details.alternatives).toHaveLength(2);
  }
  expect(await saved()).toBe(1);
});

it('saves one when 10 calls confirm it while the dashboard books it 10 times', async () => {
  const calls: { call: TestCall; proposalId: string }[] = [];
  for (let index = 0; index < 10; index++) {
    const call = await visitor.startCall();
    const { body } = await call.proposeBooking(mona, TIME);
    calls.push({ call, proposalId: body.proposalId as string });
  }

  const answers = await Promise.all([
    ...calls.map(({ call, proposalId }) => call.confirm(proposalId)),
    ...Array.from({ length: 10 }, () => visitor.book(mona, TIME)),
  ]);

  expect(answers.filter((answer) => answer.status < 300)).toHaveLength(1);
  expect(answers.filter((answer) => errorCode(answer) === 'slot_unavailable')).toHaveLength(19);
  expect(await saved()).toBe(1);
});

it('saves one appointment when the same confirm is sent 10 times in parallel', async () => {
  const call = await visitor.startCall();
  const { body } = await call.proposeBooking(mona, TIME);
  const answers = await Promise.all(Array.from({ length: 10 }, () => call.confirm(body.proposalId as string)));
  expect(answers.map((answer) => answer.status)).toEqual(Array(10).fill(200));
  expect(new Set(answers.map((answer) => answer.body.appointment.id as string)).size).toBe(1);
  expect(await saved()).toBe(1);
});

describe('the database alone', () => {
  const insert = `INSERT INTO appointments (clinic_id, doctor_id, patient_name, patient_phone, starts_at, ends_at, source, patient_id)
                  VALUES ($1, $2, 'x', '01000000001', $3, $3::timestamptz + interval '30 minutes', 'dashboard',
                          (SELECT id FROM patients WHERE clinic_id = $1 LIMIT 1))`;

  it('refuses overlaps in 20 parallel connections that skip every rule of the API', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, async (_, index) => {
        const client = new Client({ connectionString: api.databaseUrl });
        await client.connect();
        try {
          // Not the same start: each overlaps all the others by at least 10 minutes.
          const start = new Date(Date.parse(TIME) + index * 60_000);
          await client.query(insert, [visitor.clinicId, mona, start]);
        } finally {
          await client.end();
        }
      }),
    );
    const failed = results.filter((result) => result.status === 'rejected');
    expect(failed).toHaveLength(19);
    // 23P01: exclusion. 40P01: PostgreSQL ended one of two inserts that waited for each other.
    for (const { reason } of failed) expect(['23P01', '40P01']).toContain((reason as { code: string }).code);
    expect(await api.count('appointments', `doctor_id = $1 AND starts_at >= $2 AND source = 'dashboard'`, [mona, TIME])).toBe(1);
  });

  /** Holds an unsaved booking that the API cannot see, so that only the constraint can stop it. */
  async function whileHidden(work: () => Promise<Awaited<ReturnType<Visitor['book']>>>) {
    const hidden = new Client({ connectionString: api.databaseUrl });
    await hidden.connect();
    try {
      await hidden.query('BEGIN');
      await hidden.query(insert, [visitor.clinicId, mona, TIME]);
      const answer = work();
      // Wait until the API's own insert is waiting for the hidden one.
      const deadline = Date.now() + 10_000;
      while ((await api.count('pg_stat_activity', `datname = current_database() AND wait_event_type = 'Lock'`)) === 0) {
        if (Date.now() > deadline) throw new Error('The API never waited for the hidden booking');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await hidden.query('COMMIT');
      return await answer;
    } finally {
      await hidden.end();
    }
  }

  it('has the last word on a dashboard booking', async () => {
    const answer = await whileHidden(() => visitor.book(mona, TIME));
    expect(errorCode(answer)).toBe('slot_unavailable');
    expect(answer.body.error.details.reason).toBe('taken');
    expect(answer.body.error.details.alternatives).toHaveLength(2);
    expect(await saved()).toBe(1);
  });

  it('has the last word on a moved appointment', async () => {
    const { body } = await visitor.book(mona, '2026-12-29T19:00:00+02:00');
    const answer = await whileHidden(() =>
      visitor.request('PATCH', `/appointments/${body.id}`, { startsAt: TIME }),
    );
    expect(errorCode(answer)).toBe('slot_unavailable');
    expect(await saved()).toBe(1);
  });

  it('has the last word on a confirmed proposal, which is then failed', async () => {
    const call = await visitor.startCall();
    const { body } = await call.proposeBooking(mona, TIME);
    const answer = await whileHidden(() => call.confirm(body.proposalId as string));
    expect(errorCode(answer)).toBe('slot_unavailable');
    expect(answer.body.error.details.reason).toBe('taken');
    expect(await api.count('proposals', `id = $1 AND status = 'failed'`, [body.proposalId])).toBe(1);
    expect(await saved()).toBe(1);
  });
});
