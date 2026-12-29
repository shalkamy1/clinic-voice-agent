import { SystemClock } from '../src/clock';
import { loadConfig } from '../src/config';

const good = {
  DATABASE_URL: 'postgres://localhost/clinic',
  SESSION_SECRET: 's'.repeat(32),
  AI_SERVICE_KEY: 'k'.repeat(32),
};

it('uses the defaults of the contract, also for empty values', () => {
  const defaults = {
    port: 3101,
    callMaxSeconds: 180,
    callsPerVisitorPerDay: 2,
    callsPerDay: 10,
    maxLiveClinics: 500,
    testNow: null,
    production: false,
  };
  expect(loadConfig(good)).toMatchObject(defaults);
  expect(loadConfig({ ...good, PORT: '', CALLS_PER_DAY: '', TEST_NOW: '' })).toMatchObject(defaults);
});

it.each([
  [{ DATABASE_URL: '' }, 'DATABASE_URL'],
  [{ SESSION_SECRET: 's'.repeat(31) }, 'SESSION_SECRET'],
  [{ AI_SERVICE_KEY: undefined }, 'AI_SERVICE_KEY'],
  [{ PORT: 'abc' }, 'PORT'],
  [{ CALLS_PER_DAY: '-1' }, 'CALLS_PER_DAY'],
  [{ TEST_NOW: 'yesterday' }, 'TEST_NOW'],
  [{ TEST_NOW: '2026-12-28T12:00:00+02:00', NODE_ENV: 'production' }, 'TEST_NOW'],
])('refuses to start with %j', (change, name) => {
  expect(() => loadConfig({ ...good, ...change })).toThrow(name);
});

it('does not show a secret in the error', () => {
  expect(() => loadConfig({ ...good, SESSION_SECRET: 'short-secret' })).toThrow(
    expect.objectContaining({ message: expect.not.stringContaining('short-secret') as string }),
  );
});

it('starts the clock at TEST_NOW and lets it run on', async () => {
  const clock = new SystemClock(1_000_000);
  expect(clock.now()).toBeGreaterThanOrEqual(1_000_000);
  expect(clock.now()).toBeLessThan(1_001_000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(clock.now()).toBeGreaterThan(1_000_010);
});
