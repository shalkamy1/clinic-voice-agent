import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { migrate } from './postgres.mjs';

if (existsSync('.env')) loadEnvFile('.env');
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required. Set it, or copy .env.example to .env.');
  process.exit(1);
}
const applied = await migrate(process.env.DATABASE_URL);
console.log(applied.length > 0 ? `Applied: ${applied.join(', ')}` : 'The database is up to date.');
