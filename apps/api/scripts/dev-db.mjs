import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { embedded, ensureDatabase, portInUse, urlOf } from './postgres.mjs';

export const PORT = 54329;
const DATABASE = 'clinic';
const DATA = fileURLToPath(new URL('../.pgdata', import.meta.url));

/** Starts the local database, or gives null when one already runs on the port. */
export async function startDevDatabase() {
  if (await portInUse(PORT)) return null;
  const lines = [];
  const server = embedded(DATA, PORT, (line) => lines.push(String(line)));
  try {
    if (!existsSync(`${DATA}/PG_VERSION`)) await server.initialise();
    await server.start();
  } catch (error) {
    throw new Error(`PostgreSQL did not start.\n${lines.join('')}`, { cause: error });
  }
  await ensureDatabase(PORT, DATABASE);
  return server;
}

// Ctrl+C stops PostgreSQL too: embedded-postgres does that when this process exits.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startDevDatabase();
  if (server) {
    console.log(`PostgreSQL is ready: ${urlOf(PORT, DATABASE)}`);
    console.log('Press Ctrl+C to stop it.');
    // Keeps this process alive even when nothing else does.
    setInterval(() => {}, 2 ** 30);
  } else {
    console.error(`Port ${PORT} is already in use. The database may be running in another terminal.`);
    process.exitCode = 1;
  }
}
