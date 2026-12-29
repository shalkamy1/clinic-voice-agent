import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Running } from '../stack.ts';
import { SERVICE_KEY } from '../stack.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any;
export interface Answer {
  status: number;
  body: Body;
  code: string | undefined;
}

export async function send(api: Running, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(api.url + path, {
    method,
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const json = (await response.json()) as Body;
  return { status: response.status, body: json, code: json.error?.code as string | undefined, headers: response.headers };
}

/** A browser with its own clinic copy. */
export class Visitor {
  api: Running;
  cookie: string;
  clinicId: string;

  constructor(api: Running, cookie: string, clinicId: string) {
    this.api = api;
    this.cookie = cookie;
    this.clinicId = clinicId;
  }
  static async open(api: Running): Promise<Visitor> {
    const { status, body, headers } = await send(api, 'POST', '/v1/session');
    if (status !== 201) throw new Error(`No clinic copy: ${JSON.stringify(body)}`);
    return new Visitor(api, headers.get('set-cookie')!.split(';')[0]!, body.clinicId as string);
  }
  ask(method: string, path: string, body?: unknown): Promise<Answer> {
    return send(this.api, method, `/v1${path}`, body, { Cookie: this.cookie });
  }
  async doctors(): Promise<string[]> {
    return (await this.ask('GET', '/settings')).body.doctors.map((row: Body) => row.doctor.id);
  }
}

/** What the AI service sends. */
export const ai = (api: Running, method: string, path: string, body: unknown, key = SERVICE_KEY): Promise<Answer> =>
  send(api, method, `/v1/ai/calls/${path}`, body, { Authorization: `Bearer ${key}` });

export async function call(api: Running, clinicId: string): Promise<{ id: string; answer: Answer }> {
  const id = randomUUID();
  return { id, answer: await ai(api, 'PUT', id, { clinicId }) };
}

// The driver of the API, so that this folder does not need its own.
const pg = createRequire(new URL('../../apps/api/package.json', import.meta.url))('pg') as {
  Client: new (options: { connectionString: string }) => {
    connect: () => Promise<void>;
    end: () => Promise<void>;
    query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  };
};

export async function query(databaseUrl: string, sql: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query(sql, values)).rows;
  } finally {
    await client.end();
  }
}
