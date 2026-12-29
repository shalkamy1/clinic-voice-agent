import { Controller, Get } from '@nestjs/common';
import { Database } from './database';

@Controller('health')
export class HealthController {
  constructor(private readonly db: Database) {}

  @Get()
  async get(): Promise<object> {
    await this.db.query('SELECT 1');
    return { ok: true };
  }
}
