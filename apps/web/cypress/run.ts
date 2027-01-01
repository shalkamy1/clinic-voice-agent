/**
 * Browser tests against a production build.
 *
 *   npm run e2e                                   the website with the mock
 *   npm run e2e -- --api=http://localhost:3101    only by-hand.cy.ts, with a real API that is running
 *   npm run e2e -- --spec=screens                 one file
 *   npm run e2e -- --lang=ar                      in a Chrome set to Arabic
 */
import { spawn } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import cypress from 'cypress';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { values } = parseArgs({ options: { api: { type: 'string' }, spec: { type: 'string' }, lang: { type: 'string' } } });

process.env.E2E_LANG = values.lang ?? 'en-US';

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
const next = (env: Record<string, string>, ...args: string[]) =>
  spawn(process.execPath, ['node_modules/next/dist/bin/next', ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, DIST_DIR: '.next/e2e', ...env },
  });

// Pin to a working day (Monday) when running against the mock so tests do not fail on Fridays.
if (!values.api) process.env.MOCK_NOW ??= '2026-12-28T12:00:00+02:00';
const mock = values.api ? null : await (await import('../mock/server.ts')).startMock(0);
const API_URL = values.api ?? `http://127.0.0.1:${mock!.port}`;

// `next build` writes the name of its folder into these two. A fresh checkout has no next-env.d.ts.
const files = ['tsconfig.json', 'next-env.d.ts'];
const before = await Promise.all(files.map((file) => readFile(file).catch(() => null)));
const built = await new Promise((resolve) => next({ API_URL }, 'build').on('exit', resolve));
await Promise.all(files.map((file, index) => (before[index] ? writeFile(file, before[index]) : rm(file, { force: true }))));

let failed = built !== 0;
if (!failed) {
  const port = await freePort();
  const site = next({ API_URL }, 'start', '-p', String(port));
  // Cypress can also end this process by itself.
  process.once('exit', () => site.kill());
  try {
    for (let tries = 0; ; tries++) {
      if (await fetch(`http://localhost:${port}/`).then((r) => r.ok, () => false)) break;
      if (tries === 60) throw new Error('The website did not start');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const result = await cypress.run({
      browser: 'chrome',
      spec: `cypress/e2e/${values.api ? 'by-hand' : (values.spec ?? '*')}.cy.ts`,
      config: { e2e: { baseUrl: `http://localhost:${port}` }, expose: { mock: mock ? API_URL : '' } },
    });
    failed = !('totalFailed' in result) || result.totalFailed > 0;
  } finally {
    site.kill();
  }
}
await mock?.close();
process.exit(failed ? 1 : 0);
