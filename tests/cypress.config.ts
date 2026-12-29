import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { defineConfig } from 'cypress';

const ROOT = join(import.meta.dirname, '..');

/** One typed call through the real AI service code, with a scripted model. See ai/play.py */
function call({ clinicId, name }: { clinicId: string; name: string }): { said: string; endedAt: number } {
  const done = spawnSync(
    'uv',
    ['run', '--frozen', '--project', join(ROOT, 'services/ai'), 'python', join(ROOT, 'tests/ai/play.py'), clinicId, name],
    {
      cwd: join(ROOT, 'tests'),
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONPATH: join(ROOT, 'services/ai/tests') },
    },
  );
  if (done.status !== 0) throw new Error(`The call failed: ${done.stdout}${done.stderr}${String(done.error ?? '')}`);
  return { said: done.stdout, endedAt: Date.now() };
}

async function api(path: string): Promise<null> {
  const answer = await fetch(`${process.env.QA_CONTROL}${path}`);
  if (!answer.ok) throw new Error(await answer.text());
  return null;
}

// Run through `npm test`, which starts everything and sets baseUrl.
export default defineConfig({
  e2e: {
    supportFile: 'cypress/support.ts',
    specPattern: 'cypress/e2e/*.cy.ts',
    setupNodeEvents(on) {
      on('task', {
        call,
        stopApi: () => api('/stop'),
        startApi: (now: string | null) => api(`/start${now ? `?now=${encodeURIComponent(now)}` : ''}`),
      });
      on('before:browser:launch', (browser, options) => {
        if (browser.family === 'chromium') options.args.push('--window-size=1600,1200', '--force-device-scale-factor=1');
        return options;
      });
    },
  },
  screenshotsFolder: 'screenshots',
  trashAssetsBeforeRuns: true,
  video: false,
  viewportWidth: 1440,
  viewportHeight: 1000,
  retries: 0,
});
