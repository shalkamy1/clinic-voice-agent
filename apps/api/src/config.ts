import { parseInstant } from './time/cairo';

export interface Config {
  port: number;
  databaseUrl: string;
  sessionSecret: string;
  aiServiceKey: string;
  callMaxSeconds: number;
  callsPerVisitorPerDay: number;
  callsPerDay: number;
  maxLiveClinics: number;
  /** Where the clock starts, in epoch milliseconds. Null means the real time. */
  testNow: number | null;
  production: boolean;
}

export const CONFIG = Symbol('CONFIG');

/** Reads the settings, or throws one error that names every wrong variable. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];

  const text = (name: string): string => env[name]?.trim() ?? '';
  const secret = (name: string): string => {
    const value = text(name);
    if ([...value].length < 32) problems.push(`${name} must have at least 32 characters`);
    return value;
  };
  const count = (name: string, fallback: number): number => {
    const value = text(name);
    if (value === '') return fallback;
    if (!/^[0-9]{1,9}$/.test(value)) problems.push(`${name} must be a whole number`);
    return Number(value);
  };

  const production = text('NODE_ENV') === 'production';
  const databaseUrl = text('DATABASE_URL');
  if (databaseUrl === '') problems.push('DATABASE_URL is required');

  let testNow: number | null = null;
  if (text('TEST_NOW') !== '') {
    testNow = parseInstant(text('TEST_NOW'));
    if (testNow === null) problems.push('TEST_NOW must be an ISO instant with an offset');
    if (production) problems.push('TEST_NOW must not be set when NODE_ENV=production');
  }

  const config: Config = {
    port: count('PORT', 3101),
    databaseUrl,
    sessionSecret: secret('SESSION_SECRET'),
    aiServiceKey: secret('AI_SERVICE_KEY'),
    callMaxSeconds: count('CALL_MAX_SECONDS', 180),
    callsPerVisitorPerDay: count('CALLS_PER_VISITOR_PER_DAY', 2),
    callsPerDay: count('CALLS_PER_DAY', 10),
    maxLiveClinics: count('MAX_LIVE_CLINICS', 500),
    testNow,
    production,
  };
  if (problems.length > 0) throw new Error(`Wrong environment: ${problems.join('. ')}.`);
  return config;
}
