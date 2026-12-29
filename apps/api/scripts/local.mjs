/**
 * Everything the API needs on this computer, in one command: a .env with random secrets when there
 * is none, the local database, its migrations, and the API, which restarts when the code changes.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { startDevDatabase } from './dev-db.mjs';
import { migrate } from './postgres.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

if (!existsSync('.env')) {
  const example = await readFile('.env.example', 'utf8');
  const secret = () => randomBytes(32).toString('hex');
  await writeFile(
    '.env',
    example
      .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${secret()}`)
      .replace(/^AI_SERVICE_KEY=$/m, `AI_SERVICE_KEY=${secret()}`),
  );
  console.log('Made apps/api/.env with random secrets. Put the same AI_SERVICE_KEY in services/ai/.env.');
}
loadEnvFile('.env');

const database = await startDevDatabase();
console.log(database ? 'Started the local database.' : 'Using the database that is already running.');
await migrate(process.env.DATABASE_URL);

// `nest` is run with node, not through a shell, so that stopping it also works on Windows.
const nest = fileURLToPath(new URL('../node_modules/@nestjs/cli/bin/nest.js', import.meta.url));
const api = spawn(process.execPath, [nest, 'start', '--watch'], { stdio: 'inherit' });

const stop = async (code) => {
  await database?.stop();
  process.exit(code);
};
api.on('exit', (code) => void stop(code ?? 0));
