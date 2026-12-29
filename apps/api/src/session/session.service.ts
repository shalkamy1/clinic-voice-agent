import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../clock';
import { CONFIG, type Config } from '../config';
import { at, Database, type Sql } from '../database';
import { ApiError } from '../errors';
import { cairoDate, formatInstant } from '../time/cairo';
import { SEED_CLINIC, seedClinic } from './seed';

const LIFETIME = 24 * 60 * 60 * 1000;
const SESSION_LOCK = 2;

export type Role = 'receptionist' | 'manager';

/** The live clinic copy of the visitor who made the request. */
export interface VisitorClinic {
  id: string;
  role: Role;
  nameAr: string;
  nameEn: string;
  expiresAt: number;
}

interface ClinicRow {
  id: string;
  role: Role;
  name_ar: string;
  name_en: string;
  expires_at: number;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  findLive(visitorId: string): Promise<VisitorClinic | null> {
    return this.readLive(this.db, visitorId, this.clock.now());
  }

  /** The visitor's live copy, or a new one. Safe when two requests come at the same moment. */
  async start(visitorId: string): Promise<{ created: boolean; clinic: VisitorClinic }> {
    const result = await this.db.transaction(async (sql) => {
      // One start or cleanup at a time, so parallel starts cannot pass the limit or wait for each other.
      await sql.query('SELECT pg_advisory_xact_lock($1)', [SESSION_LOCK]);
      const now = this.clock.now();
      await deleteEnded(sql, now);

      const live = await this.readLive(sql, visitorId, now);
      if (live) return { created: false, clinic: live };

      const [{ alive }] = (await sql.query<{ alive: number }>('SELECT count(*) AS alive FROM clinics')) as [
        { alive: number },
      ];
      // Returned and not thrown, so that the deletion above is still saved.
      if (alive >= this.config.maxLiveClinics) return null;

      const [row] = await sql.query<ClinicRow>(
        `INSERT INTO clinics (visitor_id, name_ar, name_en, address_ar, address_en, phone, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (visitor_id) DO NOTHING RETURNING *`,
        [
          visitorId,
          SEED_CLINIC.nameAr,
          SEED_CLINIC.nameEn,
          SEED_CLINIC.addressAr,
          SEED_CLINIC.addressEn,
          SEED_CLINIC.phone,
          at(now),
          at(now + LIFETIME),
        ],
      );
      if (!row) return { created: false, clinic: (await this.readLive(sql, visitorId, now))! };
      await seedClinic(sql, row.id, cairoDate(now));
      return { created: true, clinic: visitorClinic(row) };
    });
    if (!result) throw new ApiError('demo_full');
    return result;
  }

  async setRole(clinicId: string, role: Role): Promise<VisitorClinic> {
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql }) => {
      const [row] = await sql.query<ClinicRow>('UPDATE clinics SET role = $2 WHERE id = $1 RETURNING *', [
        clinicId,
        role,
      ]);
      return visitorClinic(row!);
    });
  }

  /** Deletes ended copies with everything in them, and the call counts of past days. */
  async cleanUp(): Promise<void> {
    await this.db.transaction(async (sql) => {
      await sql.query('SELECT pg_advisory_xact_lock($1)', [SESSION_LOCK]);
      const now = this.clock.now();
      await deleteEnded(sql, now);
      await sql.query('DELETE FROM call_usage WHERE day < $1', [cairoDate(now)]);
    });
  }

  dto(clinic: VisitorClinic): object {
    return {
      clinicId: clinic.id,
      role: clinic.role,
      clinicNameAr: clinic.nameAr,
      clinicNameEn: clinic.nameEn,
      now: formatInstant(this.clock.now()),
      expiresAt: formatInstant(clinic.expiresAt),
    };
  }

  private async readLive(sql: Sql, visitorId: string, now: number): Promise<VisitorClinic | null> {
    const [row] = await sql.query<ClinicRow>('SELECT * FROM clinics WHERE visitor_id = $1 AND expires_at > $2', [
      visitorId,
      at(now),
    ]);
    return row ? visitorClinic(row) : null;
  }
}

async function deleteEnded(sql: Sql, now: number): Promise<void> {
  await sql.query('DELETE FROM clinics WHERE expires_at <= $1', [at(now)]);
}

function visitorClinic(row: ClinicRow): VisitorClinic {
  return { id: row.id, role: row.role, nameAr: row.name_ar, nameEn: row.name_en, expiresAt: row.expires_at };
}
