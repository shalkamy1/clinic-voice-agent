import { readdir, readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const USER = 'postgres';
const MIGRATIONS = new URL('../migrations/', import.meta.url);

/**
 * PostgreSQL 18 from npm. The flags matter on Windows: without them the database cannot hold Arabic,
 * and a process can stay alive after `stop()`.
 */
export function embedded(databaseDir, port, log = () => {}) {
  return new EmbeddedPostgres({
    databaseDir,
    port,
    user: USER,
    password: USER,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'io_method=sync'],
    onLog: log,
    onError: log,
  });
}

export function urlOf(port, database) {
  return `postgres://${USER}:${USER}@localhost:${port}/${database}`;
}

/** Runs the SQL files that this database has not seen, in order of name, each in its own transaction. */
export async function migrate(databaseUrl) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // One at a time, in case two are started together.
    await client.query('SELECT pg_advisory_lock(3)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((row) => row.name));
    const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith('.sql') && !done.has(name)).sort();
    for (const name of files) {
      await client.query('BEGIN');
      await client.query(await readFile(new URL(name, MIGRATIONS), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
    }
    return files;
  } finally {
    await client.end();
  }
}

export async function ensureDatabase(port, name) {
  const client = new pg.Client({ connectionString: urlOf(port, 'postgres') });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount === 0) await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }
}

export function portInUse(port) {
  return new Promise((resolve) => {
    const socket = connect({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}
