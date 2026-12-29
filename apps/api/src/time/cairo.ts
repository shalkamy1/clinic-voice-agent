import { Temporal } from '@js-temporal/polyfill';

/*
 * Three plain forms are used everywhere in the API:
 *   instant: epoch milliseconds
 *   date:    'YYYY-MM-DD' in Cairo
 *   minute:  minutes after 00:00 on the Cairo wall clock
 * This file is the only one that knows about the time zone and summer time.
 */

const ZONE = 'Africa/Cairo';
const MINUTE = 60_000;
export const DAY_MINUTES = 1440;
const LAST_DAY = Date.parse('9999-12-31T00:00:00Z');

export interface Wall {
  date: string;
  /** Holds a fraction when the instant is not on a whole minute. */
  minute: number;
}

const INSTANT = /^\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d:\d\d(\.\d+)?([Zz]|[+-]\d\d:\d\d)$/;

/** Reads an RFC 3339 instant. Null when it is not one, names a date that does not exist, or is after the year 9999 in Cairo. */
export function parseInstant(text: string): number | null {
  if (!INSTANT.test(text)) return null;
  try {
    const instant = Temporal.Instant.from(text).epochMilliseconds;
    return instant > LAST_DAY ? null : instant;
  } catch {
    return null;
  }
}

/** Writes an instant with the Cairo offset, such as 2026-12-29T17:30:00+02:00. */
export function formatInstant(instant: number): string {
  return zoned(instant).toString({ timeZoneName: 'never' });
}

export function isDate(text: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(text) || text.startsWith('0000')) return false;
  try {
    Temporal.PlainDate.from(text);
    return true;
  } catch {
    return false;
  }
}

export function toWall(instant: number): Wall {
  const time = zoned(instant);
  const seconds = time.second * 1000 + time.millisecond;
  return { date: time.toPlainDate().toString(), minute: time.hour * 60 + time.minute + seconds / MINUTE };
}

export function cairoDate(instant: number): string {
  return toWall(instant).date;
}

/**
 * The instant of a Cairo wall time. A minute of 1440 or more falls on the next date. When clocks go
 * back, the first of the two is used. When they go forward, a skipped time moves on by the gap, so
 * a caller that must not accept such a time asks `wallExists`.
 */
export function fromWall(date: string, minute: number): number {
  if (minute >= DAY_MINUTES) return fromWall(addDays(date, 1), minute - DAY_MINUTES);
  const day = startOfDay(date);
  if (day.even) return day.start + minute * MINUTE;
  return Temporal.PlainDate.from(date)
    .toPlainDateTime({ hour: Math.floor(minute / 60), minute: minute % 60 })
    .toZonedDateTime(ZONE, { disambiguation: 'compatible' }).epochMilliseconds;
}

/** False for a wall time that clocks skip when they go forward. The minute is on that date. */
export function wallExists(date: string, minute: number): boolean {
  return startOfDay(date).even || toWall(fromWall(date, minute)).minute === minute;
}

/** Stops at the end of the year 9999, because a longer year would not sort as text. */
export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * DAY_MINUTES * MINUTE;
  return new Date(Math.min(time, LAST_DAY)).toISOString().slice(0, 10);
}

/** 0 is Sunday. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

interface Day {
  start: number;
  /** The day has 24 hours, so adding minutes to its start is exact. */
  even: boolean;
}
const days = new Map<string, Day>();

function startOfDay(date: string): Day {
  let day = days.get(date);
  if (!day) {
    const start = Temporal.PlainDate.from(date).toZonedDateTime(ZONE);
    day = { start: start.epochMilliseconds, even: start.hoursInDay === 24 };
    if (days.size >= 1000) days.clear();
    days.set(date, day);
  }
  return day;
}

function zoned(instant: number): Temporal.ZonedDateTime {
  return Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(ZONE);
}
