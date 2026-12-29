import type { Appointment, Doctor, Schedule } from '@/api/types';
import { addDays, BOOKING_DAYS, type CairoTime, dateOf, timeOf, toMinutes } from './time';

/** All times are minutes of the day in Cairo. */
interface Span {
  start: number;
  end: number;
}
export type Entry = Span &
  (
    | { kind: 'appointment'; appointment: Appointment }
    /** Can be booked now */
    | { kind: 'free' }
    /** Working time that cannot be booked: it has passed, or is too short for an appointment */
    | { kind: 'empty' }
    /**
     * Outside working hours. `edge` says which side of the doctor's day it is on. `workAt` is when
     * their work starts, goes on or ended. It is not always the edge of this entry, because an
     * appointment that was kept after the hours changed can lie in between.
     */
    | { kind: 'closed'; edge: 'before' | 'between' | 'after'; workAt: number }
    | { kind: 'closed'; edge: 'all_day' }
  );
export interface Placed {
  entry: Entry;
  /** First line of the book, from 0 */
  row: number;
  rows: number;
}
export interface Book {
  /** The start time of each line. A line is not a fixed length of time. */
  lines: number[];
  /** The line that holds the current time */
  nowLine: number | null;
  columns: { doctor: Doctor; entries: Placed[] }[];
}

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

function spanOf(appointment: Appointment): Span {
  const start = toMinutes(timeOf(appointment.startsAt));
  const sameDay = dateOf(appointment.startsAt) === dateOf(appointment.endsAt);
  return { start, end: sameDay ? toMinutes(timeOf(appointment.endsAt)) : 24 * 60 };
}

function entriesOf(column: Schedule['doctors'][number], day: Span, bookable: (start: number) => boolean): Entry[] {
  const { doctor, appointments } = column;
  const hours = column.hours
    .map((range) => ({ start: toMinutes(range.start), end: toMinutes(range.end) }))
    .sort((a, b) => a.start - b.start);

  const taken: Entry[] = appointments.map((appointment) => ({
    kind: 'appointment',
    appointment,
    ...spanOf(appointment),
  }));
  const open: Entry[] = hours.flatMap((range) => {
    const slots: Entry[] = [];
    for (let start = range.start; start + doctor.appointmentMinutes <= range.end; start += doctor.appointmentMinutes) {
      const slot = { start, end: start + doctor.appointmentMinutes };
      if (!taken.some((other) => overlaps(slot, other))) {
        slots.push({ kind: doctor.active && bookable(start) ? 'free' : 'empty', ...slot });
      }
    }
    return slots;
  });
  const known = [...taken, ...open].sort((a, b) => a.start - b.start);

  // Fill what is left, so that every minute of the day belongs to one entry.
  const all: Entry[] = [];
  const first = hours[0];
  const last = hours.at(-1);
  const fill = (start: number, end: number) => {
    const inside = hours.flatMap((range) => [range.start, range.end]).filter((edge) => edge > start && edge < end);
    const edges = [...new Set(inside)];
    [start, ...edges].forEach((from, index) => {
      const span = { start: from, end: edges[index] ?? end };
      if (hours.some((range) => overlaps(span, range))) all.push({ kind: 'empty', ...span });
      else if (!first || !last) all.push({ kind: 'closed', edge: 'all_day', ...span });
      else {
        const next = hours.find((range) => range.start >= span.end);
        if (!next) all.push({ kind: 'closed', edge: 'after', workAt: last.end, ...span });
        else all.push({ kind: 'closed', edge: next === first ? 'before' : 'between', workAt: next.start, ...span });
      }
    });
  };
  let cursor = day.start;
  for (const entry of known) {
    if (entry.start > cursor) fill(cursor, entry.start);
    all.push(entry);
    cursor = entry.end;
  }
  if (cursor < day.end) fill(cursor, day.end);
  return all;
}

/**
 * Turns one day into the lines of the appointment book. A new line starts wherever any doctor has
 * something starting, so doctors with different appointment lengths share one page and every line
 * is tall enough to read and to touch. Null when nobody works and nothing is booked.
 */
export function buildBook(schedule: Schedule, now: CairoTime, onlyDoctorId?: string): Book | null {
  const columns = schedule.doctors.filter(({ doctor }) => !onlyDoctorId || doctor.id === onlyDoctorId);
  const spans = columns.flatMap(({ hours, appointments }) => [
    ...hours.map((range) => ({ start: toMinutes(range.start), end: toMinutes(range.end) })),
    ...appointments.map(spanOf),
  ]);
  if (spans.length === 0) return null;
  const day = {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
  };

  const { date } = schedule;
  const minuteNow = toMinutes(now.time);
  const bookable = (start: number) =>
    date === now.date ? start > minuteNow : date > now.date && date <= addDays(now.date, BOOKING_DAYS);

  const filled = columns.map((column) => ({ doctor: column.doctor, entries: entriesOf(column, day, bookable) }));
  const lines = [...new Set(filled.flatMap(({ entries }) => entries.map((entry) => entry.start)))].sort(
    (a, b) => a - b,
  );
  const lineAt = (minute: number) => (minute >= day.end ? lines.length : lines.indexOf(minute));

  const isNow = date === now.date && minuteNow >= day.start && minuteNow < day.end;
  return {
    lines,
    nowLine: isNow ? lines.findLastIndex((line) => line <= minuteNow) : null,
    columns: filled.map(({ doctor, entries }) => ({
      doctor,
      entries: entries.map((entry) => {
        const row = lineAt(entry.start);
        return { entry, row, rows: lineAt(entry.end) - row };
      }),
    })),
  };
}

export interface DaySummary {
  total: number;
  /** Only for today */
  next: Appointment | null;
}

export function summarise(schedule: Schedule, now: CairoTime): DaySummary {
  const all = schedule.doctors.flatMap(({ appointments }) => appointments);
  const next =
    schedule.date === now.date
      ? all
          .filter((appointment) => timeOf(appointment.startsAt) > now.time)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0]
      : undefined;
  return { total: all.length, next: next ?? null };
}
