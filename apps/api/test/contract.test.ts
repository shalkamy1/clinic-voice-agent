import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_STATUS } from '../src/errors';
import { errorCode, SERVICE_KEY, TestApi, type Visitor } from './support/api';
import { errorCodes, operations } from './support/contract';

let api: TestApi;
let visitor: Visitor;
beforeAll(async () => {
  api = await TestApi.start();
  visitor = await api.visitor();
});
afterAll(() => api.stop());

const urlOf = (path: string): string => path.replace(/\{\w+\}/g, () => randomUUID());
const isAi = (path: string): boolean => path.startsWith('/v1/ai/');
const isOpen = (operation: { security?: object[] }): boolean => operation.security?.length === 0;

const closed = operations.filter(({ operation }) => !isOpen(operation));
const names = closed.map(({ method, path }) => [method, path] as const);

it('knows the same error codes as the contract', () => {
  expect(Object.keys(ERROR_STATUS).sort()).toEqual([...errorCodes].sort());
});

it('answers every status that the contract lists for a code', () => {
  for (const { operation } of operations) {
    for (const [status, codes] of Object.entries(operation['x-error-codes'] ?? {})) {
      for (const code of codes) expect([code, ERROR_STATUS[code as keyof typeof ERROR_STATUS]]).toEqual([code, Number(status)]);
    }
  }
});

it('runs the schema of docs/ARCHITECTURE.md', () => {
  const architecture = readFileSync(join(__dirname, '../../../docs/ARCHITECTURE.md'), 'utf8').replaceAll('\r', '');
  const migration = readFileSync(join(__dirname, '../migrations/001_init.sql'), 'utf8').replaceAll('\r', '');
  expect(migration.trim()).toBe(/```sql\n(CREATE EXTENSION[^]*?)```/.exec(architecture)![1]!.trim());
});

it('is healthy when it reaches the database', async () => {
  expect(await api.request('GET', '/v1/health')).toMatchObject({ status: 200, body: { ok: true } });
});

describe('who may call what', () => {
  it.each(names)('%s %s needs its own credentials', async (method, path) => {
    const headers: Record<string, string> = isAi(path) ? { Cookie: visitor.cookie } : { Authorization: `Bearer ${SERVICE_KEY}` };
    const code = isAi(path) ? 'bad_service_key' : 'no_session';
    // The cookie opens nothing for the AI service, and the key opens nothing on the dashboard.
    for (const answer of [await api.request(method, urlOf(path)), await api.request(method, urlOf(path), { headers })]) {
      expect([answer.status, errorCode(answer)]).toEqual([401, code]);
    }
  });

  it.each(['', 'Bearer', 'Bearer ', `Basic ${SERVICE_KEY}`, `Bearer ${SERVICE_KEY}x`, `Bearer ${SERVICE_KEY.slice(1)}`])(
    'refuses the service key %p',
    async (Authorization) => {
      const answer = await api.request('POST', `/v1/ai/calls/${randomUUID()}/end`, { headers: { Authorization } });
      expect(errorCode(answer)).toBe('bad_service_key');
    },
  );
});

describe('broken requests', () => {
  const send = (body: string, path = '/v1/session/role') =>
    api.raw('PUT', path, body, { Cookie: visitor.cookie });

  it('refuses text that is not JSON', async () => {
    expect(errorCode(await send('{'))).toBe('validation_failed');
  });

  it('refuses unknown fields and names them', async () => {
    const answer = await send('{"role":"manager","x":1}');
    expect(answer.body.error.details.fields).toEqual([{ path: 'x', problem: 'Unknown field' }]);
  });

  it('refuses a body over 4 MB', async () => {
    const answer = await send(JSON.stringify({ role: 'x'.repeat(4 * 1024 * 1024) }));
    expect([answer.status, errorCode(answer)]).toEqual([400, 'validation_failed']);
  });

  it('refuses an ID that is not one', async () => {
    const answer = await visitor.get('/calls/abc');
    expect([answer.status, errorCode(answer)]).toEqual([400, 'validation_failed']);
  });

  it('gives the same error shape for a path that does not exist', async () => {
    const answer = await api.raw('GET', '/v1/nothing');
    expect([answer.status, errorCode(answer)]).toEqual([404, 'not_found']);
  });

  it('sends no CORS headers and lets nothing be cached', async () => {
    const { headers } = await api.request('GET', '/v1/session', {
      headers: { Cookie: visitor.cookie, Origin: 'https://example.com' },
    });
    expect(headers.get('access-control-allow-origin')).toBeNull();
    expect(headers.get('cache-control')).toBe('no-store');
  });
});
