export default {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { diagnostics: false }] },
  // One PostgreSQL for the whole run. Every test file gets its own database in it.
  globalSetup: './test/support/start-postgres.mjs',
  globalTeardown: './test/support/stop-postgres.mjs',
  testTimeout: 30_000,
};
