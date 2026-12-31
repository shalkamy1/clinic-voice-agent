import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client, Pool } from 'pg';
import { createApp } from '../../src/app';
import { CleanupJob } from '../../src/session/cleanup.job';
import { Clock } from '../../src/clock';
import { loadConfig } from '../../src/config';
import { parseInstant } from '../../src/time/cairo';
import { checkExchange } from './contract';

export const SERVICE_KEY = 'test-service-key-test-service-key-1';
export const SESSION_SECRET = 'test-session-secret-test-session-secret';
/** The moment the contract's examples use: Monday 28 December 2026 at noon. */
export const NOON = '2026-12-28T12:00:00+02:00';

export class TestClock extends Clock {
  constructor(private time: number) {
    super();
  }
  now(): number {
    return this.time;
  }
  set(instant: string): void {
    this.time = parseInstant(instant)!;
  }
  forward(seconds: number): void {
    this.time += seconds * 1000;
  }
}

// Bodies are checked against the contract, so tests can read them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = any;

export interface Answer {
  status: number;
  body: Body;
  headers: Headers;
}

export interface Options {
  body?: unknown;
  headers?: Record<string, string>;
}

/** A real API over HTTP with its own PostgreSQL database and a clock the test moves. */
export class TestApi {
  private constructor(
    readonly app: NestExpressApplication,
    readonly clock: TestClock,
    readonly db: Pool,
    readonly databaseUrl: string,
    readonly url: string,
  ) {}

  static async start(env: Record<string, string> = {}): Promise<TestApi> {
    const base = `postgres://postgres:postgres@localhost:${process.env.TEST_PG_PORT}`;
    const name = `test_${randomUUID().replaceAll('-', '')}`;
    const admin = new Client({ connectionString: `${base}/postgres` });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name} TEMPLATE migrated`);
    await admin.end();

    const databaseUrl = `${base}/${name}`;
    const clock = new TestClock(parseInstant(NOON)!);
    const config = loadConfig({
      DATABASE_URL: databaseUrl,
      SESSION_SECRET,
      AI_SERVICE_KEY: SERVICE_KEY,
      CALLS_PER_VISITOR_PER_DAY: '1000',
      CALLS_PER_DAY: '1000',
      ...env,
    });
    const app = await createApp(config, { clock, logger: ['fatal', 'error'] });
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    return new TestApi(app, clock, new Pool({ connectionString: databaseUrl }), databaseUrl, `http://localhost:${port}`);
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.db.end();
  }

  async request(method: string, path: string, { body, headers }: Options = {}): Promise<Answer> {
    const answer = await this.raw(method, path, body === undefined ? undefined : JSON.stringify(body), headers);
    checkExchange(method, path, body, answer.status, answer.body);
    return answer;
  }

  /** Sends text as it is and does not check the contract. */
  async raw(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Answer> {
    const response = await fetch(this.url + path, {
      method,
      body,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }

  ai(method: string, path: string, body?: unknown): Promise<Answer> {
    return this.request(method, `/v1/ai/calls/${path}`, {
      body,
      headers: { Authorization: `Bearer ${SERVICE_KEY}` },
    });
  }

  async visitor(): Promise<Visitor> {
    const { body, headers } = await this.request('POST', '/v1/session');
    return new Visitor(this, headers.get('set-cookie')!.split(';')[0]!, body.clinicId as string);
  }

  cleanUp(): Promise<void> {
    return this.app.get(CleanupJob).run();
  }

  async count(table: string, where = 'true', values: unknown[] = []): Promise<number> {
    const { rows } = await this.db.query<{ count: string }>(`SELECT count(*) FROM ${table} WHERE ${where}`, values);
    return Number(rows[0]!.count);
  }
}

/** A browser with a clinic copy. */
export class Visitor {
  constructor(
    readonly api: TestApi,
    readonly cookie: string,
    readonly clinicId: string,
  ) {}

  request(method: string, path: string, body?: unknown): Promise<Answer> {
    return this.api.request(method, `/v1${path}`, { body, headers: { Cookie: this.cookie } });
  }
  get(path: string): Promise<Answer> {
    return this.request('GET', path);
  }

  /** The seed doctors: mona, karim, sara. */
  async doctors(): Promise<Record<'mona' | 'karim' | 'sara', string>> {
    const { body } = await this.get('/settings');
    const [mona, karim, sara] = body.doctors.map((row: Body) => row.doctor.id as string) as [string, string, string];
    return { mona, karim, sara };
  }

  book(doctorId: string, startsAt: string, patientName = 'علي حسين', patientPhone = '01112345678'): Promise<Answer> {
    return this.request('POST', '/appointments', { doctorId, startsAt, patientName, patientPhone });
  }

  async revision(): Promise<number> {
    return (await this.get('/updates')).body.revision as number;
  }

  async startCall(accountId?: string): Promise<TestCall> {
    const id = randomUUID();
    const { status, body } = await this.api.ai('PUT', id, { clinicId: this.clinicId, accountId });
    if (status !== 201) throw new Error(`The call did not start: ${JSON.stringify(body)}`);
    return new TestCall(this, id);
  }
}

/** The AI service in one call. */
export class TestCall {
  constructor(
    readonly visitor: Visitor,
    readonly id: string,
  ) {}

  send(method: string, path: string, body: unknown): Promise<Answer> {
    return this.visitor.api.ai(method, `${this.id}/${path}`, body);
  }
  times(body: unknown): Promise<Answer> {
    return this.send('POST', 'availability', body);
  }
  search(name: string, phone: string): Promise<Answer> {
    return this.send('POST', 'appointments/search', { name, phone });
  }
  propose(body: object): Promise<Answer> {
    return this.send('POST', 'proposals', { callerTurn: 1, ...body });
  }
  proposeBooking(doctorId: string, startsAt: string, more: object = {}): Promise<Answer> {
    return this.propose({
      kind: 'book',
      doctorId,
      startsAt,
      patientName: 'منال فؤاد',
      patientPhone: '01298765432',
      ...more,
    });
  }
  confirm(proposalId: string, callerTurn = 2): Promise<Answer> {
    return this.send('POST', `proposals/${proposalId}/confirm`, { callerTurn, callerSaid: 'أيوه' });
  }
  /** Proposes and confirms a booking, and gives the appointment. */
  async booked(doctorId: string, startsAt: string, more: object = {}): Promise<Body> {
    const proposal = await this.proposeBooking(doctorId, startsAt, more);
    const { status, body } = await this.confirm(proposal.body.proposalId as string);
    if (status !== 200) throw new Error(`Not booked: ${JSON.stringify(body)}`);
    return body.appointment;
  }
  callback(body: object): Promise<Answer> {
    return this.send('PUT', 'callback', { reason: 'caller_asked', summary: 'عايز يكلم حد', ...body });
  }
  end(endReason = 'completed', more: object = {}): Promise<Answer> {
    return this.send('POST', 'end', { endReason, summary: 'ملخص', transcript: [], ...more });
  }
}

export function errorCode(answer: Answer): string {
  return answer.body.error?.code as string;
}
