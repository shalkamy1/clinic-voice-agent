import { rm } from 'node:fs/promises';

export default async function stop() {
  const { server, folder } = globalThis.testPostgres;
  await server.stop();
  // Windows can hold the files for a moment after the process has ended.
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
