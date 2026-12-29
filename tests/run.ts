/**
 * Every check that needs more than one service. Builds the API and the website, then starts a temporary
 * PostgreSQL, the API on 3101 and the website on 3100.
 *
 *   npm test                          everything
 *   npm test -- --only=browser        one part: service, ai or browser
 *   npm test -- --only=browser --spec=calls
 *   npm test -- --skip-build          when nothing in apps changed since the last build
 *   npm test -- --timer               also waits 10 minutes for the API's own deletion timer
 */
import { cp, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { finish, MANY_CALLS, newDatabase, portInUse, ROOT, SERVICE_KEY, startApi, startPostgres, startWeb, TESTS } from './stack.ts';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    spec: { type: 'string', default: '*' },
    'skip-build': { type: 'boolean', default: false },
    timer: { type: 'boolean', default: false },
  },
});
const parts = values.only ? [values.only] : ['service', 'ai', 'browser'];
const API_PORT = 3101;
const WEB_PORT = 3100;

for (const app of ['api', 'web']) {
  if (!existsSync(join(ROOT, 'apps', app, 'node_modules'))) throw new Error(`Run npm install in apps/${app} first.`);
}
// The build also replaces the files that a running API or website uses.
for (const port of [API_PORT, WEB_PORT]) {
  if (await portInUse(port)) throw new Error(`Port ${port} is in use. Stop the API and the website first.`);
}

/** Cypress runs from a copy in this folder. See "Cypress on this computer" in README.md. */
async function cypressHere(): Promise<string | undefined> {
  if (process.platform !== 'win32') return process.env.CYPRESS_CACHE_FOLDER;
  const { version } = (await import('cypress/package.json', { with: { type: 'json' } })).default;
  const cache = join(TESTS, '.cypress');
  if (!existsSync(join(cache, version))) {
    const shared = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Cypress/Cache', version);
    if (!existsSync(shared)) throw new Error('Cypress is not installed. Run: npx cypress install');
    console.log('Copying Cypress into tests/.cypress. This is done once and takes some minutes.');
    // Renamed at the end, so that a copy that was interrupted is not used.
    const unfinished = join(cache, `${version}-unfinished`);
    await rm(unfinished, { recursive: true, force: true });
    await cp(shared, unfinished, { recursive: true });
    await rename(unfinished, join(cache, version));
  }
  return cache;
}

const results: [string, boolean][] = [];

if (!values['skip-build']) {
  // The website saves the address of the API when it is built.
  const built = await Promise.all([
    finish(process.execPath, ['node_modules/@nestjs/cli/bin/nest.js', 'build'], join(ROOT, 'apps/api')),
    finish(process.execPath, ['node_modules/next/dist/bin/next', 'build'], join(ROOT, 'apps/web'), {
      API_URL: `http://localhost:${API_PORT}`,
    }),
  ]);
  if (built.some((code) => code !== 0)) process.exit(1);
}

const postgres = await startPostgres();
const stops: (() => Promise<unknown>)[] = [];
try {
  const jobs: Promise<unknown>[] = [];
  if (parts.includes('service')) {
    const files = ['access', 'input', 'limits', 'deletion'].map((name) => `service/${name}.test.ts`);
    jobs.push(
      finish(process.execPath, ['--test', ...files], TESTS, {
        QA_PG_PORT: String(postgres.port),
        QA_TIMER: values.timer ? '1' : '',
      }).then((code) => results.push(['service', code === 0])),
    );
  }

  if (parts.includes('ai') || parts.includes('browser')) {
    const database = await newDatabase(postgres.port);
    let api: Awaited<ReturnType<typeof startApi>> | null = await startApi(database, MANY_CALLS, API_PORT);
    stops.push(async () => api?.stop());
    const uv = ['run', '--frozen', '--project', join(ROOT, 'services/ai'), 'python'];
    const env = { API_URL: `http://localhost:${API_PORT}`, AI_SERVICE_KEY: SERVICE_KEY, PYTHONUTF8: '1' };

    if (parts.includes('ai')) {
      jobs.push(finish('uv', [...uv, '-m', 'pytest', '-c', 'ai/pytest.ini', 'ai'], TESTS, env).then((code) => results.push(['ai', code === 0])));
    }
    // The browser tests stop the API and move its clock, so nothing else may use it then.
    await Promise.all(jobs);

    if (parts.includes('browser')) {
      const web = await startWeb(WEB_PORT);
      stops.push(web.stop);
      // Lets a browser test stop the API, and start it again with another clock.
      const control = createServer((request, response) => {
        const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
        void (async () => {
          await api?.stop();
          api = null;
          if (pathname === '/start') {
            const now = searchParams.get('now');
            api = await startApi(database, { ...MANY_CALLS, ...(now ? { TEST_NOW: now } : {}) }, API_PORT);
          }
        })().then(
          () => response.end('ok'),
          (error: unknown) => response.writeHead(500).end(String(error)),
        );
      });
      await new Promise<void>((resolve) => control.listen(0, '127.0.0.1', resolve));
      stops.push(() => new Promise((resolve) => control.close(resolve)));
      const address = control.address() as { port: number };

      const cache = await cypressHere();
      if (cache) process.env.CYPRESS_CACHE_FOLDER = cache;
      Object.assign(process.env, env, { QA_CONTROL: `http://127.0.0.1:${address.port}` });
      const { default: cypress } = await import('cypress');
      const outcome = await cypress.run({
        project: TESTS,
        browser: 'chrome',
        spec: join(TESTS, `cypress/e2e/${values.spec}.cy.ts`),
        config: { e2e: { baseUrl: web.url } },
      });
      results.push(['browser', 'totalFailed' in outcome && outcome.totalFailed === 0 && outcome.totalTests > 0]);
    }
  }
  await Promise.all(jobs);
} finally {
  for (const stop of stops.reverse()) await stop();
  await postgres.stop();
}

console.log(results.map(([name, ok]) => `${name}: ${ok ? 'passed' : 'FAILED'}`).join('\n'));
process.exitCode = results.length > 0 && results.every(([, ok]) => ok) ? 0 : 1;
