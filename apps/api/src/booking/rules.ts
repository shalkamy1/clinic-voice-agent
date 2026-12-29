import { addDays, cairoDate, DAY_MINUTES, fromWall, toWall, wallExists, weekday } from '../time/cairo';

/*
 * The booking rules (architecture, section 5). Pure functions over a snapshot of one clinic copy:
 * the dashboard and the AI service both go through them, and nothing here reads a clock or a database.
 */

export const MAX_DAYS_AHEAD = 60;
export const ALTERNATIVE_DAYS = 14;

export interface WorkingRange {
  weekday: number;
  /** Minutes after midnight. */
  start: number;
  end: number;
}

export interface Doctor {
  id: string;
  nameAr: string;
  nameEn: string;
  specialty: string;
  position: number;
  minutes: number;
  hours: WorkingRange[];
}

export interface Booked {
  id: string;
  doctorId: string;
  start: number;
  end: number;
}

/** What the rules need to know about a clinic copy at one moment. */
export interface Calendar {
  now: number;
  /** Active doctors by position. */
  doctors: Doctor[];
  holidays: Set<string>;
  /** Booked appointments that have not ended yet. */
  booked: Booked[];
}

/** One start time of one doctor. */
export interface Start {
  doctor: Doctor;
  at: number;
  minute: number;
}

/** In the order of the contract. A later one is closer to being free. */
export const REASONS = [
  'past',
  'too_far',
  'holiday',
  'doctor_off',
  'outside_hours',
  'not_a_start_time',
  'taken',
] as const;
export type Reason = (typeof REASONS)[number];

export function closestToFree(reasons: Reason[]): Reason {
  return REASONS[Math.max(...reasons.map((reason) => REASONS.indexOf(reason)))]!;
}

export function endOf(doctor: Doctor, start: number): number {
  return start + doctor.minutes * 60_000;
}

export function rangesOn(doctor: Doctor, date: string): WorkingRange[] {
  const day = weekday(date);
  return doctor.hours.filter((range) => range.weekday === day);
}

/** Every start time of a doctor on a date, free or not. Holidays are not looked at. */
export function startsOn(doctor: Doctor, date: string): Start[] {
  const starts: Start[] = [];
  for (const range of rangesOn(doctor, date)) {
    for (let minute = range.start; minute + doctor.minutes <= range.end; minute += doctor.minutes) {
      if (wallExists(date, minute)) starts.push({ doctor, at: fromWall(date, minute), minute });
    }
  }
  return starts.sort((a, b) => a.at - b.at);
}

/** The reasons that close a whole date, whatever the time. */
export function dateReason(calendar: Calendar, doctor: Doctor, date: string): Reason | null {
  if (date > addDays(cairoDate(calendar.now), MAX_DAYS_AHEAD)) return 'too_far';
  if (calendar.holidays.has(date)) return 'holiday';
  if (rangesOn(doctor, date).length === 0) return 'doctor_off';
  return null;
}

export function fitsHours(doctor: Doctor, date: string, minute: number): boolean {
  return rangesOn(doctor, date).some((range) => minute >= range.start && minute + doctor.minutes <= range.end);
}

function isTaken(calendar: Calendar, start: Start, ignoreId?: string): boolean {
  const end = endOf(start.doctor, start.at);
  return calendar.booked.some(
    (other) =>
      other.doctorId === start.doctor.id && other.id !== ignoreId && other.start < end && other.end > start.at,
  );
}

/** Why a wall time cannot be booked, or null when it is free. */
export function reasonAt(
  calendar: Calendar,
  doctor: Doctor,
  date: string,
  minute: number,
  at: number,
  ignoreId?: string,
): Reason | null {
  if (at <= calendar.now) return 'past';
  const closed = dateReason(calendar, doctor, date);
  if (closed) return closed;
  if (!fitsHours(doctor, date, minute)) return 'outside_hours';
  const start = startsOn(doctor, date).find((candidate) => candidate.at === at && candidate.minute === minute);
  if (!start) return 'not_a_start_time';
  return isTaken(calendar, start, ignoreId) ? 'taken' : null;
}

/** Why an instant cannot be booked, or null when it is free. `ignoreId` is the appointment being moved. */
export function reasonFor(calendar: Calendar, doctor: Doctor, at: number, ignoreId?: string): Reason | null {
  const wall = toWall(at);
  return reasonAt(calendar, doctor, wall.date, wall.minute, at, ignoreId);
}

export function isFree(calendar: Calendar, start: Start, ignoreId?: string): boolean {
  return start.at > calendar.now && !isTaken(calendar, start, ignoreId);
}

export function freeStartsOn(calendar: Calendar, doctor: Doctor, date: string, ignoreId?: string): Start[] {
  if (dateReason(calendar, doctor, date)) return [];
  return startsOn(doctor, date).filter((start) => isFree(calendar, start, ignoreId));
}

/**
 * Up to two starts closest to `wanted`, in time order and never at the same time. On equal distance
 * the earlier wins, then the doctor with the lower position.
 */
export function closestTwo(starts: Start[], wanted: number): Start[] {
  const byDistance = [...starts].sort(
    (a, b) =>
      Math.abs(a.at - wanted) - Math.abs(b.at - wanted) || a.at - b.at || a.doctor.position - b.doctor.position,
  );
  const first = byDistance[0];
  if (!first) return [];
  const second = byDistance.find((start) => start.at !== first.at);
  return second ? [first, second].sort((a, b) => a.at - b.at) : [first];
}

/** Every free start from now to 14 days after the wanted date. */
export function freeUntil(
  calendar: Calendar,
  doctors: Doctor[],
  wantedDate: string,
  ignoreId?: string,
): Start[] {
  const today = cairoDate(calendar.now);
  const limit = addDays(today, MAX_DAYS_AHEAD);
  const wantedLast = addDays(wantedDate, ALTERNATIVE_DAYS);
  const last = wantedLast < limit ? wantedLast : limit;
  const free: Start[] = [];
  for (let date = today; date <= last; date = addDays(date, 1)) {
    for (const doctor of doctors) free.push(...freeStartsOn(calendar, doctor, date, ignoreId));
  }
  return free;
}

/** The two free starts closest to the wanted time. */
export function alternatives(
  calendar: Calendar,
  doctors: Doctor[],
  wanted: number,
  wantedDate = cairoDate(wanted),
  moving?: Booked,
): Start[] {
  const free = freeUntil(calendar, doctors, wantedDate, moving?.id)
    // Its own old time is free for the rules, but moving an appointment to where it is helps no one.
    .filter((start) => !(moving && start.doctor.id === moving.doctorId && start.at === moving.start));
  return closestTwo(free, wanted);
}

/** A stretch of wall time on one date. The start is included and the end is not. */
export interface Window {
  from: number;
  to: number;
}
export const WHOLE_DAY: Window = { from: 0, to: DAY_MINUTES };

export function startsIn(doctor: Doctor, date: string, window: Window): Start[] {
  return startsOn(doctor, date).filter((start) => start.minute >= window.from && start.minute < window.to);
}

/** Why a window with no free start has none (section 6.3). */
export function windowReason(calendar: Calendar, doctor: Doctor, date: string, window: Window): Reason {
  if (fromWall(date, window.to) <= calendar.now) return 'past';
  const closed = dateReason(calendar, doctor, date);
  if (closed) return closed;
  const starts = startsIn(doctor, date, window);
  if (starts.length === 0) return 'outside_hours';
  return starts.every((start) => start.at <= calendar.now) ? 'past' : 'taken';
}
