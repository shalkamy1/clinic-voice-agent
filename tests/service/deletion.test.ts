/** FR-DEM-4 and NFR-4. The API is stopped and started again with a later clock on the same database. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newDatabase, startApi } from '../stack.ts';
import { ai, call, query, Visitor } from './client.ts';

const pgPort = Number(process.env.QA_PG_PORT);

/** How many rows each table has for this clinic copy, for every table that has the column. */
async function rowsOf(database: string, clinicId: string): Promise<Record<string, number>> {
  const tables = await query(database, `SELECT table_name FROM information_schema.columns WHERE column_name = 'clinic_id' AND table_schema = 'public'`);
  const counts: Record<string, number> = {};
  for (const name of ['clinics', ...tables.map((row) => String(row.table_name))]) {
    const column = name === 'clinics' ? 'id' : 'clinic_id';
    const [row] = await query(database, `SELECT count(*)::int AS n FROM ${name} WHERE ${column} = $1`, [clinicId]);
    counts[name] = Number(row!.n);
  }
  return counts;
}

async function usedCopy() {
  const database = await newDatabase(pgPort);
  const api = await startApi(database);
  const visitor = await Visitor.open(api);
  const [doctorId] = await visitor.doctors();
  const { id } = await call(api, visitor.clinicId);
  const { body } = await ai(api, 'POST', `${id}/proposals`, {
    kind: 'book', callerTurn: 1, doctorId, startsAt: '2027-01-05T10:00:00+02:00', patientName: 'منى أحمد', patientPhone: '01012345678',
  });
  assert.equal((await ai(api, 'POST', `${id}/proposals/${body.proposalId}/confirm`, { callerTurn: 2, callerSaid: 'أيوه' })).status, 200);
  await ai(api, 'PUT', `${id}/callback`, { reason: 'caller_asked', summary: 'عايز موظف' });
  const transcript = [{ speaker: 'caller', text: 'أيوه', at: '2026-12-28T12:00:05+02:00', hearingMs: null, thinkingMs: null, speakingMs: null }];
  assert.equal((await ai(api, 'POST', `${id}/end`, { endReason: 'completed', summary: 'ملخص', transcript })).status, 200);
  const patient = await visitor.ask('POST', '/patients', { name: 'منى علي', phone: '01012345678' });
  assert.equal((await visitor.ask('POST', `/patients/${patient.body.id}/notes`, { text: 'ملاحظة' })).status, 201);
  assert.equal((await visitor.ask('POST', '/account', { name: 'منى أحمد', phone: '01012345678', password: 'made-up-password' })).status, 201);
  await api.stop();
  const before = await rowsOf(database, visitor.clinicId);
  assert.equal(Object.keys(before).length, 14);
  for (const [table, rows] of Object.entries(before)) assert.ok(rows > 0, `${table} is empty before the test`);
  return { database, visitor };
}

test('a copy works for 24 hours, then it is closed, and the next visitor deletes all of it', async () => {
  const { database, visitor } = await usedCopy();

  let api = await startApi(database, { TEST_NOW: '2026-12-29T11:59:00+02:00' });
  visitor.api = api;
  assert.equal((await visitor.ask('GET', '/calls')).body.calls.length, 1);
  await api.stop();

  api = await startApi(database, { TEST_NOW: '2026-12-29T12:01:00+02:00' });
  visitor.api = api;
  try {
    for (const path of ['/session', '/schedule?date=2026-12-29', '/calls', '/settings']) {
      assert.equal((await visitor.ask('GET', path)).code, 'session_expired', path);
    }
    assert.equal((await call(api, visitor.clinicId)).answer.code, 'clinic_not_found');

    const next = await Visitor.open(api);
    const left = await rowsOf(database, visitor.clinicId);
    assert.deepEqual(Object.values(left).filter((rows) => rows > 0), []);
    assert.ok((await rowsOf(database, next.clinicId)).appointments! > 0);
  } finally {
    await api.stop();
  }
});

test('the timer in the API deletes it when nobody comes', { skip: process.env.QA_TIMER ? false : 'takes 10 minutes: npm test -- --timer' }, async () => {
  const { database, visitor } = await usedCopy();
  const api = await startApi(database, { TEST_NOW: '2026-12-29T12:01:00+02:00' });
  try {
    await new Promise((resolve) => setTimeout(resolve, 9 * 60_000));
    assert.equal((await rowsOf(database, visitor.clinicId)).clinics, 1);
    await new Promise((resolve) => setTimeout(resolve, 75_000));
    assert.deepEqual(Object.values(await rowsOf(database, visitor.clinicId)).filter((rows) => rows > 0), []);
  } finally {
    await api.stop();
  }
});
