/**
 * The API always sends instants with the Cairo offset, so the date and clock time can be read
 * straight from the text. Only "now" has to be converted, and Intl does that with real
 * time zone data. The computer's own time zone is never used.
 */
export const dateOf = (instant: string) => instant.slice(0, 10);
export const timeOf = (instant: string) => instant.slice(11, 16);

const cairo = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export interface CairoTime {
  date: string;
  time: string;
}

export function cairoTime(epochMs: number): CairoTime {
  const part = Object.fromEntries(cairo.formatToParts(epochMs).map(({ type, value }) => [type, value]));
  return { date: `${part.year}-${part.month}-${part.day}`, time: `${part.hour}:${part.minute}` };
}

/** Works on the calendar only, so summer time cannot shift it. */
export function addDays(date: string, days: number): string {
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function isDate(text: string | null): text is string {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const utc = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(utc.getTime()) && utc.toISOString().startsWith(text);
}

/** 0 is Sunday, as in the API. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The API takes bookings up to this many days after today. */
export const BOOKING_DAYS = 60;
