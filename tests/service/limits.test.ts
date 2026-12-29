/** NFR-2 and NFR-3 with the limits that the API uses when nobody sets them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newDatabase, startApi } from '../stack.ts';
import { ai, call, Visitor } from './client.ts';

const pgPort = Number(process.env.QA_PG_PORT);
const defaults = { CALL_MAX_SECONDS: '', CALLS_PER_VISITOR_PER_DAY: '', CALLS_PER_DAY: '', MAX_LIVE_CLINICS: '' };

test('2 calls a visitor, 10 a day, and the dashboard goes on', async () => {
  const api = await startApi(await newDatabase(pgPort), defaults);
  try {
    const visitors = await Promise.all(Array.from({ length: 8 }, () => Visitor.open(api)));
    const first = visitors[0]!;
    const { answer } = await call(api, first.clinicId);
    assert.equal(Date.parse(answer.body.deadlineAt) - Date.parse(answer.body.startedAt), 180_000);
    assert.equal((await call(api, first.clinicId)).answer.status, 201);
    const third = (await call(api, first.clinicId)).answer;
    assert.deepEqual([third.status, third.code], [429, 'visitor_limit_reached']);
    assert.equal(third.body.error.details.resetsAt, '2026-12-29T00:00:00+02:00');

    // 14 more at the same moment, for the 8 places that are left
    const rest = await Promise.all(visitors.slice(1).flatMap(({ clinicId }) => [call(api, clinicId), call(api, clinicId)]));
    assert.equal(rest.filter(({ answer: { status } }) => status === 201).length, 8);
    assert.equal(rest.filter(({ answer: { code } }) => code === 'daily_limit_reached').length, 6);

    const [doctorId] = await first.doctors();
    const booked = await first.ask('POST', '/appointments', {
      doctorId, startsAt: '2027-01-05T10:00:00+02:00', patientName: 'سمير فؤاد', patientPhone: '01000000044',
    });
    assert.equal(booked.status, 201);
    for (const path of ['/schedule?date=2027-01-05', '/calls', '/callbacks', '/stats', '/settings', '/updates']) {
      assert.equal((await first.ask('GET', path)).status, 200, path);
    }
  } finally {
    await api.stop();
  }
});

test('a call is over after 3 minutes, but an emergency can still be reported', async () => {
  const database = await newDatabase(pgPort);
  let api = await startApi(database, defaults);
  const visitor = await Visitor.open(api);
  const { id } = await call(api, visitor.clinicId);
  const [doctorId] = await visitor.doctors();
  const when = { said: 'بكرة', day: { kind: 'tomorrow' }, time: { kind: 'any' } };
  assert.equal((await ai(api, 'POST', `${id}/availability`, { doctorId, when })).status, 200);
  await api.stop();

  api = await startApi(database, { ...defaults, TEST_NOW: '2026-12-28T12:04:00+02:00' });
  try {
    assert.equal((await ai(api, 'POST', `${id}/availability`, { doctorId, when })).code, 'call_ended');
    assert.equal((await ai(api, 'PUT', `${id}/callback`, { reason: 'emergency', summary: 'نزيف' })).status, 201);
    visitor.api = api;
    assert.equal((await visitor.ask('GET', '/updates')).body.openEmergencies.length, 1);
  } finally {
    await api.stop();
  }
});
