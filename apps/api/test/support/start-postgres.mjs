import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { embedded, ensureDatabase, migrate, urlOf } from '../../scripts/postgres.mjs';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export default async function start() {
  const folder = await mkdtemp(join(tmpdir(), 'clinic-api-test-'));
  const port = await freePort();
  const lines = [];
  const server = embedded(join(folder, 'data'), port, (line) => lines.push(String(line)));
  try {
    await server.initialise();
    await server.start();
  } catch (error) {
    throw new Error(`PostgreSQL did not start.\n${lines.join('')}`, { cause: error });
  }
  globalThis.testPostgres = { server, folder };
  // Test files copy this one, which is faster than running the migrations again.
  await ensureDatabase(port, 'migrated');
  await migrate(urlOf(port, 'migrated'));
  process.env.TEST_PG_PORT = String(port);
}
