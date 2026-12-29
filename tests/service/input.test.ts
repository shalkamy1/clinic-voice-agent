/** Values that only a hand-made request sends. Both were reported by the API review. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MANY_CALLS, newDatabase, type Running, startApi } from '../stack.ts';
import { ai, call, Visitor } from './client.ts';

let api: Running;
before(async () => {
  api = await startApi(await newDatabase(Number(process.env.QA_PG_PORT)), MANY_CALLS);
});
after(() => api.stop());

const patient = { patientName: 'سمير فؤاد', patientPhone: '01000000044' };
const refused = ['too_far', 'slot_unavailable', 'validation_failed'];

test('a time in the year 10000 is never booked', async () => {
  const visitor = await Visitor.open(api);
  const [doctorId] = await visitor.doctors();
  const booking = { doctorId, startsAt: '9999-12-31T09:00:00-22:00', ...patient };
  const byHand = await visitor.ask('POST', '/appointments', booking);
  const { id } = await call(api, visitor.clinicId);
  const byCall = await ai(api, 'POST', `${id}/proposals`, { kind: 'book', callerTurn: 1, ...booking });
  for (const answer of [byHand, byCall]) assert.ok(refused.includes(answer.code ?? ''), JSON.stringify(answer.body));
});

test('a caller turn that the database cannot hold is a bad request, not a crash', async () => {
  const visitor = await Visitor.open(api);
  const [doctorId] = await visitor.doctors();
  const { id } = await call(api, visitor.clinicId);
  const body = { kind: 'book', callerTurn: 2 ** 31, doctorId, startsAt: '2027-01-05T10:00:00+02:00', ...patient };
  const answer = await ai(api, 'POST', `${id}/proposals`, body);
  assert.deepEqual([answer.status, answer.code], [400, 'validation_failed']);
});
