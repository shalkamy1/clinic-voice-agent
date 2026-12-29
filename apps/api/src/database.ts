import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';
import { Clock } from './clock';
import { CONFIG, type Config } from './config';
import { ApiError, type ErrorCode } from './errors';

/** Anything that can run SQL: the pool, or one transaction. */
export interface Sql {
  query<T extends QueryResultRow>(text: string, values?: unknown[]): Promise<T[]>;
}

// Dates stay text and big counters become numbers. Without this, `pg` turns a date into midnight in
// the computer's own time zone.
const parsers: Record<number, (value: string) => unknown> = {
  [types.builtins.DATE]: (value) => value,
  [types.builtins.TIMESTAMPTZ]: (value) => new Date(value).getTime(),
  [types.builtins.INT8]: Number,
};
const typeParsers = {
  getTypeParser: (oid: number, format?: 'text' | 'binary') =>
    parsers[oid] ?? (types.getTypeParser(oid, format) as (value: string) => unknown),
};

/** Ends a transaction without saving anything, and gives its caller this answer. */
class Unchanged {
  constructor(readonly value: unknown) {}
}

export interface ClinicWrite {
  sql: Sql;
  /** The time after this write got its turn. Check rules against this one. */
  now: number;
  /** Return this to undo everything in the transaction, the new revision included. */
  unchanged(this: void, value: unknown): never;
}

@Injectable()
export class Database implements Sql, OnApplicationShutdown {
  private readonly logger = new Logger(Database.name);
  private readonly pool: Pool;

  constructor(
    @Inject(CONFIG) config: Config,
    private readonly clock: Clock,
  ) {
    this.pool = new Pool({ connectionString: config.databaseUrl, types: typeParsers });
    // An idle connection that breaks must not stop the process. The next query opens a new one.
    this.pool.on('error', (error) => this.logger.warn(`Idle connection lost: ${error.message}`));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }

  async query<T extends QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(text, values)).rows;
  }

  async transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await work(sqlOf(client));
      await client.query('COMMIT');
      return result;
    } catch (thrown) {
      await client.query('ROLLBACK').catch((error: Error) => (broken = error));
      if (thrown instanceof Unchanged) return thrown.value as T;
      throw thrown;
    } finally {
      client.release(broken);
    }
  }

  /**
   * Every write to a clinic copy goes through here (architecture, section 4). The first statement
   * refuses an ended copy, makes writes to one copy take turns, and raises its revision.
   */
  async writeClinic<T>(clinicId: string, whenEnded: ErrorCode, work: (write: ClinicWrite) => Promise<T>): Promise<T> {
    return this.transaction(async (sql) => {
      const [clinic] = await sql.query<{ expires_at: number }>(
        `UPDATE clinics SET revision = revision + 1 WHERE id = $1 AND expires_at > $2 RETURNING expires_at`,
        [clinicId, at(this.clock.now())],
      );
      // Read the clock again, because this may have waited for another write.
      const now = this.clock.now();
      if (!clinic || clinic.expires_at <= now) throw new ApiError(whenEnded);
      return work({
        sql,
        now,
        unchanged: (value) => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- caught in `transaction`
          throw new Unchanged(value);
        },
      });
    });
  }
}

/** An instant as a SQL value. */
export function at(instant: number): Date {
  return new Date(instant);
}

/** The database refused two overlapping booked appointments (FR-APT-6). */
export function isOverlap(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === '23P01';
}

function sqlOf(client: PoolClient): Sql {
  return {
    query: async <T extends QueryResultRow>(text: string, values: unknown[] = []) =>
      (await client.query<T>(text, values)).rows,
  };
}
