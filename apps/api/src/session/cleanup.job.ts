import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { SessionService } from './session.service';

const EVERY = 10 * 60 * 1000;

@Injectable()
export class CleanupJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CleanupJob.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly sessions: SessionService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), EVERY);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** A failed run is only logged. The next one deletes what this one did not. */
  async run(): Promise<void> {
    try {
      await this.sessions.cleanUp();
    } catch (error) {
      this.logger.error(`Deletion failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
