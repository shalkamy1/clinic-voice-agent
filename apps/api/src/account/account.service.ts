import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { callState, type CallRow } from '../calls/calls';
import { Clock } from '../clock';
import { at, Database } from '../database';
import { ApiError } from '../errors';
import { formatInstant } from '../time/cairo';
import { cleanPhone, personName, phoneInput, text } from '../validation';
import { hashPassword, isPassword } from './password';

const MAX_TRIES = 5;
const CLOSED_FOR = 15 * 60_000;

export const registerBody = z.strictObject({ name: personName, phone: phoneInput, password: text(8, 128) });
export const logInBody = z.strictObject({ phone: phoneInput, password: text(1, 128) });

export interface Account {
  id: string;
  name: string;
  phone: string;
}

@Injectable()
export class AccountService {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async register(clinicId: string, body: z.output<typeof registerBody>): Promise<Account> {
    const phone = cleanPhone(body.phone);
    const password = await hashPassword(body.password);
    return this.db.writeClinic(clinicId, 'session_expired', async ({ sql, now }) => {
      const [account] = await sql.query<Account>(
        `INSERT INTO patient_accounts (clinic_id, name, phone, password, tries_since, created_at)
         VALUES ($1, $2, $3, $4, $5, $5) ON CONFLICT (clinic_id, phone) DO NOTHING RETURNING id, name, phone`,
        [clinicId, body.name, phone, password, at(now)],
      );
      if (!account) throw new ApiError('account_exists');
      return account;
    });
  }

  async logIn(clinicId: string, body: z.output<typeof logInBody>): Promise<Account> {
    const phone = cleanPhone(body.phone);
    const now = this.clock.now();
    // The try is counted before the password is read, so that many at once cannot pass together.
    const [account] = await this.db.query<Account & { password: string }>(
      `UPDATE patient_accounts
       SET tries = CASE WHEN tries_since <= $3 THEN 1 ELSE tries + 1 END,
           tries_since = CASE WHEN tries = 0 OR tries_since <= $3 THEN $4 ELSE tries_since END
       WHERE clinic_id = $1 AND phone = $2 AND (tries < ${MAX_TRIES} OR tries_since <= $3)
       RETURNING id, name, phone, password`,
      [clinicId, phone, at(now - CLOSED_FOR), at(now)],
    );
    if (!account) {
      const [closed] = await this.db.query<{ tries_since: number }>(
        'SELECT tries_since FROM patient_accounts WHERE clinic_id = $1 AND phone = $2',
        [clinicId, phone],
      );
      if (closed) throw new ApiError('too_many_logins', { resetsAt: formatInstant(closed.tries_since + CLOSED_FOR) });
    }
    if (!(await isPassword(body.password, account?.password)) || !account) throw new ApiError('wrong_login');
    await this.db.query('UPDATE patient_accounts SET tries = 0 WHERE id = $1', [account.id]);
    return { id: account.id, name: account.name, phone: account.phone };
  }

  async find(clinicId: string, id: string): Promise<Account | null> {
    const [account] = await this.db.query<Account>(
      'SELECT id, name, phone FROM patient_accounts WHERE clinic_id = $1 AND id = $2',
      [clinicId, id],
    );
    return account ?? null;
  }

  async calls(clinicId: string, accountId: string): Promise<object> {
    const calls = await this.db.query<CallRow>(
      `SELECT id, started_at, deadline_at, ended_at, result FROM calls
       WHERE clinic_id = $1 AND account_id = $2 ORDER BY started_at DESC, id`,
      [clinicId, accountId],
    );
    return { calls: calls.map((call) => accountCallDto(call, this.clock.now())) };
  }

  async call(clinicId: string, accountId: string, callId: string): Promise<object> {
    const [call] = await this.db.query<CallRow>(
      'SELECT * FROM calls WHERE clinic_id = $1 AND account_id = $2 AND id = $3',
      [clinicId, accountId, callId],
    );
    if (!call) throw new ApiError('not_found');
    return { call: accountCallDto(call, this.clock.now()), transcript: call.transcript };
  }
}

/** Without the summary, which is written for the staff. */
function accountCallDto(call: CallRow, now: number): object {
  return { id: call.id, startedAt: formatInstant(call.started_at), state: callState(call, now), result: call.result };
}
