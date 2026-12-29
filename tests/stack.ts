/** Starts and stops the real parts: PostgreSQL, the compiled API and the built website. Nothing is mocked. */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { embedded, ensureDatabase, migrate, portInUse, urlOf } from '../apps/api/scripts/postgres.mjs';

export const TESTS = fileURLToPath(new URL('.', import.meta.url));
export const ROOT = join(TESTS, '..');
/** Only for these tests. The API and the AI service of a test run get the same one. */
export const SERVICE_KEY = 'qa-service-key-qa-service-key-qa-1234';
/** Monday, the moment that the examples of docs/ARCHITECTURE.md use. The clock runs on from here. */
export const NOON = '2026-12-28T12:00:00+02:00';
/** So that the checks of other rules do not run into the daily limits. */
export const MANY_CALLS = { CALLS_PER_VISITOR_PER_DAY: '1000', CALLS_PER_DAY: '1000' };

export { portInUse };

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Runs a program to its end and gives its exit code. */
export function finish(command: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

export interface Database {
  port: number;
  stop: () => Promise<void>;
}

/** A PostgreSQL in a temporary folder. Never the one with your own data in apps/api/.pgdata. */
export async function startPostgres(): Promise<Database> {
  await mkdir(join(TESTS, '.tmp'), { recursive: true });
  const folder = await mkdtemp(join(TESTS, '.tmp', 'pg-'));
  const port = await freePort();
  const lines: string[] = [];
  const server = embedded(join(folder, 'data'), port, ((line: unknown) => lines.push(String(line))) as unknown as () => void);
  try {
    await server.initialise();
    await server.start();
  } catch (error) {
    throw new Error(`PostgreSQL did not start.\n${lines.join('')}`, { cause: error });
  }
  return {
    port,
    stop: async () => {
      await server.stop();
      await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    },
  };
}

/** A new, empty database with the real migrations. */
export async function newDatabase(postgresPort: number): Promise<string> {
  const name = `qa_${randomUUID().replaceAll('-', '')}`;
  await ensureDatabase(postgresPort, name);
  const url = urlOf(postgresPort, name);
  await migrate(url);
  return url;
}

export interface Running {
  url: string;
  stop: () => Promise<void>;
}

async function untilItAnswers(url: string, child: ChildProcess, what: string): Promise<void> {
  for (let tries = 0; tries < 120; tries++) {
    if (child.exitCode !== null) throw new Error(`${what} ended with code ${child.exitCode}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} did not answer at ${url}`);
}

function stopper(child: ChildProcess): () => Promise<void> {
  // Also when this process ends early, so that nothing is left running.
  const last = () => void child.kill();
  process.once('exit', last);
  return () =>
    new Promise((resolve) => {
      process.removeListener('exit', last);
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill();
    });
}

/** The compiled API. It runs in this folder, so it never reads apps/api/.env. */
export async function startApi(databaseUrl: string, env: Record<string, string> = {}, port?: number): Promise<Running> {
  const at = port ?? (await freePort());
  const child = spawn(process.execPath, [join(ROOT, 'apps/api/dist/main.js')], {
    cwd: TESTS,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      PORT: String(at),
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: 'qa-session-secret-qa-session-secret-1',
      AI_SERVICE_KEY: SERVICE_KEY,
      TEST_NOW: NOON,
      ...env,
    },
  });
  const stop = stopper(child);
  const url = `http://localhost:${at}`;
  await untilItAnswers(`${url}/v1/health`, child, 'The API');
  return { url, stop };
}

/** The built website, as `npm start` runs it. */
export async function startWeb(port: number): Promise<Running> {
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], {
    cwd: join(ROOT, 'apps/web'),
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const stop = stopper(child);
  const url = `http://localhost:${port}`;
  await untilItAnswers(url, child, 'The website');
  return { url, stop };
}
