import { addDays, cairoDate, DAY_MINUTES, fromWall, toWall, weekday } from '../time/cairo';
import { dayLabel, timeLabel, type Label } from '../time/labels';
import { prayerMinutes } from '../time/prayers';
import {
  ALTERNATIVE_DAYS,
  alternatives,
  closestToFree,
  closestTwo,
  dateReason,
  fitsHours,
  freeUntil,
  isFree,
  reasonAt,
  startsIn,
  startsOn,
  WHOLE_DAY,
  windowReason,
  type Calendar,
  type Doctor,
  type Reason,
  type Start,
} from './rules';
import { MINUTE_PHRASES, type ClockWords, type DayWords, type TimeWords, type When } from './when';

/* Turns spoken words into times and checks them (architecture, section 6). Pure, like the rules. */

export type TimesAnswer =
  | { status: 'available' | 'options'; slots: Start[] }
  | { status: 'unavailable'; reason: Reason; slots: Start[] }
  | { status: 'ambiguous'; about: 'day' | 'time'; options: { label: Label; when: When }[] };

export function answerTimes(calendar: Calendar, doctors: Doctor[], when: When): TimesAnswer {
  const today = cairoDate(calendar.now);
  if (when.day.kind === 'any') return answerAnyDay(calendar, doctors, when);

  const dates = resolveDay(calendar.now, when.day, () =>
    readings(when.time, today).every((reading) => hasPassed(calendar.now, today, reading.span)),
  );
  if (dates.length === 2) {
    return {
      status: 'ambiguous',
      about: 'day',
      options: dates.map((date) => ({
        label: dayLabel(date),
        when: { ...when, day: { kind: 'exact_date', date } },
      })),
    };
  }

  const date = dates[0]!;
  const choice = chooseReading(readings(when.time, date), (span) => fits(calendar, doctors, date, span));
  return choice === 'ask' ? askTime(when) : answerOn(calendar, doctors, date, choice);
}

// ---------------------------------------------------------------- the day

/** One date, or the two dates that the words fit. `timePassed` says if the asked time is over today. */
function resolveDay(
  now: number,
  day: Exclude<DayWords, { kind: 'any' }>,
  timePassed: () => boolean,
): string[] {
  const wall = toWall(now);
  const today = wall.date;
  const daysAhead = (days: number): string[] =>
    // From 00:00 to 03:59 many callers still count from the day before.
    wall.minute < 4 * 60 ? [addDays(today, days - 1), addDays(today, days)] : [addDays(today, days)];

  switch (day.kind) {
    case 'today':
      return [today];
    case 'tomorrow':
      return daysAhead(1);
    case 'day_after_tomorrow':
      return daysAhead(2);
    case 'in_days':
      return daysAhead(day.count);
    case 'in_weeks':
      return daysAhead(day.count * 7);
    case 'exact_date':
      return [day.date];
    case 'month_day':
      return [nextMonthDay(today, day.day, day.month)];
    case 'weekday':
      return resolveWeekday(today, day.weekday, day.which, timePassed);
  }
}

function resolveWeekday(
  today: string,
  wanted: number,
  which: Extract<DayWords, { kind: 'weekday' }>['which'],
  timePassed: () => boolean,
): string[] {
  const todayIs = weekday(today);
  const next = addDays(today, (wanted - todayIs + 7) % 7 || 7);
  // The clinic week runs from Saturday to Friday.
  const weekEnd = addDays(today, (5 - todayIs + 7) % 7);
  const inThisWeek = next <= weekEnd;

  if (which === 'next') return inThisWeek ? [next, addDays(next, 7)] : [next];
  if (which === 'after_next') {
    return inThisWeek ? [addDays(next, 7), addDays(next, 14)] : [addDays(next, 7)];
  }
  if (todayIs !== wanted || timePassed()) return [next];
  return which === 'this' ? [today] : [today, next];
}

/** The first such date from today on. Months without that day are skipped. */
function nextMonthDay(today: string, day: number, month?: number): string {
  for (let date = today; ; date = addDays(date, 1)) {
    if (Number(date.slice(8, 10)) === day && (month === undefined || Number(date.slice(5, 7)) === month)) {
      return date;
    }
  }
}

// --------------------------------------------------------------- the time

/** A single time or a window, as wall minutes on the named date, or on the next one. */
type Span = { nextDate: boolean } & (
  | { kind: 'at'; minute: number }
  | { kind: 'window'; from: number; to: number; near: 'from' | 'to' }
);

interface Reading {
  span: Span;
  /** The one that is used when neither of two readings fits. */
  fallback: boolean;
}

function window(from: number, to: number, near: 'from' | 'to' = 'from', nextDate = false): Span {
  return { kind: 'window', from, to, near, nextDate };
}

/** One reading of the time words, or two for a clock time with no part of the day. */
function readings(time: TimeWords, date: string): Reading[] {
  if (time.kind === 'clock') {
    return clockMinutes(time).map((minute, index, all) => ({
      span: clockSpan(minute, time.relation),
      fallback: index === all.length - 1,
    }));
  }
  return [{ span: plainSpan(time, date), fallback: true }];
}

function plainSpan(time: Exclude<TimeWords, { kind: 'clock' }>, date: string): Span {
  if (time.kind === 'any') return window(WHOLE_DAY.from, WHOLE_DAY.to);
  if (time.kind === 'period') {
    const periods = { morning: [6, 12], noon: [12, 15], afternoon: [15, 17], evening: [17, 20], night: [20, 24] };
    const [from, to] = periods[time.period] as [number, number];
    return window(from * 60, to * 60);
  }
  const prayers = prayerMinutes(date);
  const at = prayers[time.prayer];
  if (time.relation === 'at') return window(at - 30, at + 30);
  if (time.relation === 'before') return window(at - 120, at, 'to');
  const ends = {
    fajr: 12 * 60,
    dhuhr: prayers.asr,
    asr: prayers.maghrib,
    maghrib: prayers.isha,
    isha: DAY_MINUTES,
  };
  return window(at, ends[time.prayer]);
}

/** Wall minutes of a clock time: two when it can be morning or evening. 1440 and up is after midnight. */
function clockMinutes(time: ClockWords): number[] {
  const extra = time.minute ?? (time.minutePhrase ? MINUTE_PHRASES[time.minutePhrase] : 0);
  const onSameDate = (hour: number): number => (hour * 60 + extra + DAY_MINUTES) % DAY_MINUTES;
  const { hour } = time;
  if (hour === 0 || hour >= 13) return [onSameDate(hour)];

  const h12 = hour % 12;
  switch (time.part) {
    case 'am':
    case 'dawn':
      return [onSameDate(h12)];
    case 'pm':
    case 'afternoon':
      return [onSameDate(h12 + 12)];
    case 'morning':
      return [onSameDate(hour)];
    case 'noon':
      return [onSameDate(hour === 11 ? 11 : h12 + 12)];
    case 'evening':
      // 12 in the evening or at night is the end of the named day.
      return [hour === 12 ? DAY_MINUTES + extra : onSameDate(h12 + 12)];
    case 'night':
      return [hour === 12 ? DAY_MINUTES + extra : onSameDate(hour >= 5 ? hour + 12 : hour)];
    case 'unspecified':
      return [onSameDate(h12), onSameDate(h12 + 12)];
  }
}

function clockSpan(minute: number, relation: ClockWords['relation']): Span {
  // "Before midnight" at the end of a day stays on that day.
  if (relation === 'before' && minute === DAY_MINUTES) return window(DAY_MINUTES - 180, DAY_MINUTES, 'to');
  const nextDate = minute >= DAY_MINUTES;
  const onDate = minute % DAY_MINUTES;
  if (relation === 'at') return { kind: 'at', minute: onDate, nextDate };
  if (relation === 'after') return window(onDate, Math.min(onDate + 180, DAY_MINUTES), 'from', nextDate);
  return window(Math.max(onDate - 180, 0), onDate, 'to', nextDate);
}

function dateOf(date: string, span: Span): string {
  return span.nextDate ? addDays(date, 1) : date;
}

function hasPassed(now: number, date: string, span: Span): boolean {
  return fromWall(dateOf(date, span), span.kind === 'at' ? span.minute : span.to) <= now;
}

/** Later than now and inside the working hours of a searched doctor. Appointments are ignored. */
function fits(calendar: Calendar, doctors: Doctor[], named: string, span: Span): boolean {
  const date = dateOf(named, span);
  return doctors.some((doctor) => {
    if (dateReason(calendar, doctor, date)) return false;
    if (span.kind === 'at') {
      return fromWall(date, span.minute) > calendar.now && fitsHours(doctor, date, span.minute);
    }
    return startsIn(doctor, date, span).some((start) => start.at > calendar.now);
  });
}

/** The reading to use, or 'ask' when two fit. */
function chooseReading(all: Reading[], fitsSomewhere: (span: Span) => boolean): Span | 'ask' {
  if (all.length === 1) return all[0]!.span;
  const fitting = all.filter((reading) => fitsSomewhere(reading.span));
  if (fitting.length === 2) return 'ask';
  return (fitting[0] ?? all.find((reading) => reading.fallback)!).span;
}

function askTime(when: When): TimesAnswer {
  const time = when.time as ClockWords;
  const [am, pm] = clockMinutes(time) as [number, number];
  return {
    status: 'ambiguous',
    about: 'time',
    options: [
      { label: timeLabel(am), when: { ...when, time: { ...time, part: 'am' } } },
      { label: timeLabel(pm), when: { ...when, time: { ...time, part: 'pm' } } },
    ],
  };
}

// ------------------------------------------------------------- the answer

function freeMatches(calendar: Calendar, doctors: Doctor[], named: string, span: Span): Start[] {
  const date = dateOf(named, span);
  return doctors.flatMap((doctor) => {
    if (dateReason(calendar, doctor, date)) return [];
    const starts =
      span.kind === 'at'
        ? startsOn(doctor, date).filter((start) => start.minute === span.minute)
        : startsIn(doctor, date, span);
    return starts.filter((start) => isFree(calendar, start));
  });
}

function reasonOn(calendar: Calendar, doctor: Doctor, named: string, span: Span): Reason {
  const date = dateOf(named, span);
  if (span.kind === 'window') return windowReason(calendar, doctor, date, span);
  // Only asked when no doctor is free, so there always is a reason.
  return reasonAt(calendar, doctor, date, span.minute, fromWall(date, span.minute)) ?? 'taken';
}

function answerOn(calendar: Calendar, doctors: Doctor[], named: string, span: Span): TimesAnswer {
  const date = dateOf(named, span);
  const wanted = fromWall(date, span.kind === 'at' ? span.minute : span[span.near]);
  const free = freeMatches(calendar, doctors, named, span);
  if (free.length > 0) {
    // Doctors are in order of position, so the first free one is the one to offer.
    return span.kind === 'at'
      ? { status: 'available', slots: [free[0]!] }
      : { status: 'options', slots: closestTwo(free, wanted) };
  }
  return {
    status: 'unavailable',
    reason: closestToFree(doctors.map((doctor) => reasonOn(calendar, doctor, named, span))),
    slots: alternatives(calendar, doctors, wanted, date),
  };
}

/** Day `any`: today and the 14 days after it, looked at together. */
function answerAnyDay(calendar: Calendar, doctors: Doctor[], when: When): TimesAnswer {
  const today = cairoDate(calendar.now);
  const dates = Array.from({ length: ALTERNATIVE_DAYS + 1 }, (_, days) => addDays(today, days));

  // Two readings only happen for a clock time, which does not depend on the date.
  const choice = chooseReading(readings(when.time, today), (span) =>
    dates.some((date) => fits(calendar, doctors, date, span)),
  );
  if (choice === 'ask') return askTime(when);
  // A prayer moves from day to day, so its window is worked out for each date.
  const spanOn = (date: string): Span => (when.time.kind === 'clock' ? choice : plainSpan(when.time, date));

  const free = dates.flatMap((date) => freeMatches(calendar, doctors, date, spanOn(date)));
  if (free.length > 0) return { status: 'options', slots: closestTwo(free, calendar.now) };
  return {
    status: 'unavailable',
    reason: closestToFree(
      dates.flatMap((date) => doctors.map((doctor) => reasonOn(calendar, doctor, date, spanOn(date)))),
    ),
    slots: closestTwo(freeUntil(calendar, doctors, today), calendar.now),
  };
}
