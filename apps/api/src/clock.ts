/** The one place the API reads the time from. Tests replace it. */
export abstract class Clock {
  /** Epoch milliseconds. */
  abstract now(): number;
}

export class SystemClock extends Clock {
  private readonly shift: number;

  /** With `startAt`, the clock starts there and runs on (TEST_NOW). */
  constructor(startAt: number | null = null) {
    super();
    this.shift = startAt === null ? 0 : startAt - Date.now();
  }

  now(): number {
    return Date.now() + this.shift;
  }
}
