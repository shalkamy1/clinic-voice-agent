import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { endOf, type Calendar, type Doctor } from '../src/booking/rules';
import { answerTimes, type TimesAnswer } from '../src/booking/spoken';
import type { DayWords, TimeWords } from '../src/booking/when';
import { seedAppointments, seedDoctors, seedHoliday } from '../src/session/seed';
import { formatInstant, fromWall } from '../src/time/cairo';

const SEED_DAY = '2026-12-28';
const doctors = seedDoctors(['mona', 'karim', 'sara']);
const mona = doctors[0]!;
const added: Doctor = {
  id: 'new',
  nameAr: 'د. جديد',
  nameEn: 'Dr. New',
  specialty: 'general',
  position: 4,
  minutes: 30,
  hours: [],
};

/** The seed clinic of section 6.4, looked at from another moment. */
function calendar(now: string, more: Partial<Calendar> = {}): Calendar {
  const [date, clock] = now.split(' ') as [string, string];
  return {
    now: fromWall(date, minutes(clock)),
    doctors,
    holidays: new Set([seedHoliday(SEED_DAY)]),
    booked: seedAppointments(doctors, SEED_DAY).map(({ doctor, start }, index) => ({
      id: String(index),
      doctorId: doctor.id,
      start,
      end: endOf(doctor, start),
    })),
    ...more,
  };
}

function minutes(clock: string): number {
  const [hour, minute] = clock.split(':').map(Number) as [number, number];
  return hour * 60 + minute;
}

const wall = (at: number): string => formatInstant(at).slice(0, 16).replace('T', ' ');

function shortAnswer(answer: TimesAnswer): string {
  if (answer.status === 'ambiguous') {
    const options = answer.options.map(({ when }) =>
      answer.about === 'day' ? (when.day as { date: string }).date : (when.time as { part: string }).part,
    );
    return `ambiguous ${answer.about} ${options.join(', ')}`;
  }
  const reason = answer.status === 'unavailable' ? ` ${answer.reason}` : '';
  return `${answer.status}${reason} ${answer.slots.map((slot) => wall(slot.at)).join(', ')}`.trim();
}

function ask(now: string, day: DayWords, time: TimeWords, searched = [mona], more: Partial<Calendar> = {}): string {
  return shortAnswer(answerTimes(calendar(now, more), searched, { said: 'x', day, time }));
}

const clock = (hour: number, part: string = 'unspecified', more: object = {}): TimeWords =>
  ({ kind: 'clock', hour, part, relation: 'at', ...more }) as TimeWords;

describe('the examples of section 6.4, read from docs/ARCHITECTURE.md', () => {
  const text = readFileSync(join(__dirname, '../../../docs/ARCHITECTURE.md'), 'utf8');
  const table = text.split('<!-- examples:start -->')[1]!.split('<!-- examples:end -->')[0]!;
  const rows = table
    .trim()
    .split('\n')
    .slice(2)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()) as [string, string, string, string, string, string]);

  it('finds all of them', () => {
    expect(rows.length).toBeGreaterThanOrEqual(27);
  });

  it.each(rows)('%s: at %s, %s, %s, %s', (_number, now, doctor, dayText, timeText, expected) => {
    const searched = { mona, new: added }[doctor]!;
    expect(ask(now, readDay(dayText), readTime(timeText), [searched])).toBe(expected);
  });

  function readDay(words: string): DayWords {
    const [kind, value, which] = words.split(' ') as [string, string, string];
    if (kind === 'weekday') return { kind, weekday: Number(value), which } as DayWords;
    if (kind === 'month_day') return { kind, day: Number(value) };
    if (kind === 'in_days' || kind === 'in_weeks') return { kind, count: Number(value) };
    return { kind } as DayWords;
  }

  function readTime(words: string): TimeWords {
    const [kind, value, ...rest] = words.split(' ') as [string, string, ...string[]];
    if (kind === 'any') return { kind };
    if (kind === 'maghrib') return { kind: 'prayer', prayer: kind, relation: value as 'after' };
    const parts = ['am', 'pm', 'dawn', 'morning', 'noon', 'afternoon', 'evening', 'night'];
    const part = rest.find((word) => parts.includes(word)) ?? 'unspecified';
    const minutePhrase = rest.find((word) => !parts.includes(word));
    return clock(Number(value), part, minutePhrase ? { minutePhrase } : {});
  }
});

describe('days', () => {
  const six = clock(6, 'evening');

  it('counts tomorrow normally from 04:00 on', () => {
    expect(ask('2026-12-29 04:00', { kind: 'tomorrow' }, six)).toBe('available 2026-12-30 18:00');
    expect(ask('2026-12-29 03:59', { kind: 'tomorrow' }, six)).toBe('ambiguous day 2026-12-29, 2026-12-30');
  });

  it('never asks about today after midnight', () => {
    expect(ask('2026-12-29 00:30', { kind: 'today' }, six)).toBe('available 2026-12-29 18:00');
  });

  it('drops today when the weekday is said after the asked time has passed', () => {
    const monday = { kind: 'weekday', weekday: 1, which: 'unspecified' } as const;
    expect(ask('2026-12-28 19:00', monday, six)).toBe('available 2027-01-04 18:00');
    expect(ask('2026-12-28 19:00', { ...monday, which: 'this' }, six)).toBe('available 2027-01-04 18:00');
    // 9 in the evening is still possible.
    expect(ask('2026-12-28 19:00', monday, clock(9))).toBe('ambiguous day 2026-12-28, 2027-01-04');
    // The window has ended.
    expect(ask('2026-12-28 12:00', monday, { kind: 'period', period: 'morning' })).toBe(
      'options 2027-01-04 09:00, 2027-01-04 09:30',
    );
  });

  it('treats "next Monday" on a Monday as a week later, without asking', () => {
    expect(ask('2026-12-28 12:00', { kind: 'weekday', weekday: 1, which: 'next' }, six)).toBe(
      'available 2027-01-04 18:00',
    );
  });

  it('finds the first such date of a month', () => {
    expect(ask('2026-12-28 12:00', { kind: 'month_day', day: 5 }, six)).toBe('available 2027-01-05 18:00');
    expect(ask('2026-12-28 12:00', { kind: 'month_day', day: 28 }, six)).toBe('available 2026-12-28 18:00');
    expect(ask('2027-01-31 12:00', { kind: 'month_day', day: 30 }, clock(6))).toBe('available 2027-03-30 18:00');
    expect(ask('2026-12-28 12:00', { kind: 'month_day', day: 5, month: 3 }, clock(6))).toMatch(/^unavailable too_far/);
    expect(ask('2026-12-28 12:00', { kind: 'month_day', day: 29, month: 2 }, clock(6))).toMatch(/^unavailable too_far/);
  });

  it('allows 60 days ahead and no more', () => {
    const inDays = (count: number) => ask('2026-12-28 12:00', { kind: 'in_days', count }, six);
    // Day 58 is a Wednesday, day 60 is a Friday.
    expect(inDays(58)).toBe('available 2027-02-24 18:00');
    expect(ask('2026-12-29 12:00', { kind: 'in_days', count: 60 }, six)).toBe('available 2027-02-27 18:00');
    expect(ask('2026-12-29 12:00', { kind: 'exact_date', date: '2027-02-28' }, six)).toMatch(
      /^unavailable too_far 2027-02-27/,
    );
  });

  it('survives dates at both ends of the calendar', () => {
    expect(ask('2026-12-28 12:00', { kind: 'exact_date', date: '9999-12-31' }, clock(12, 'night'))).toMatch(/too_far/);
    expect(ask('2026-12-28 12:00', { kind: 'exact_date', date: '0001-01-01' }, six)).toBe('unavailable past');
  });
});

describe('clock times', () => {
  const at = (hour: number, part: string, more: object = {}) =>
    ask('2026-12-28 00:01', { kind: 'exact_date', date: '2026-12-31' }, clock(hour, part, more), [always]);
  /** Works around the clock, so that any time can be seen in the answer. */
  const always: Doctor = {
    ...added,
    id: 'always',
    minutes: 10,
    hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: 0, end: 1439 })),
  };

  it.each([
    [5, 'am', '05:00'],
    [12, 'am', '00:00'],
    [4, 'dawn', '04:00'],
    [5, 'pm', '17:00'],
    [12, 'pm', '12:00'],
    [5, 'afternoon', '17:00'],
    [6, 'evening', '18:00'],
    [9, 'morning', '09:00'],
    [12, 'morning', '12:00'],
    [11, 'noon', '11:00'],
    [12, 'noon', '12:00'],
    [2, 'noon', '14:00'],
    [9, 'night', '21:00'],
    [5, 'night', '17:00'],
    [2, 'night', '02:00'],
    [0, 'evening', '00:00'],
    [17, 'morning', '17:00'],
  ])('%i %s', (hour, part, expected) => {
    expect(at(hour, part)).toBe(`available 2026-12-31 ${expected}`);
  });

  it.each([
    ['ten', '17:10'],
    ['third', '17:20'],
    ['half', '17:30'],
    ['less_third', '16:40'],
    ['less_ten', '16:50'],
  ])('five and %s', (minutePhrase, expected) => {
    expect(at(5, 'pm', { minutePhrase })).toBe(`available 2026-12-31 ${expected}`);
  });

  it.each([
    ['five', '17:05'],
    ['quarter', '17:15'],
    ['half_less_five', '17:25'],
    ['half_plus_five', '17:35'],
    ['less_quarter', '16:45'],
    ['less_five', '16:55'],
  ])('five and %s is inside the hours, but this doctor does not start then', (minutePhrase, wanted) => {
    const [first, second] = [Number(wanted.slice(3)) - 5, Number(wanted.slice(3)) + 5];
    expect(at(5, 'pm', { minutePhrase })).toBe(
      `unavailable not_a_start_time 2026-12-31 ${wanted.slice(0, 3)}${String(first).padStart(2, '0')}, ` +
        `2026-12-31 ${second === 60 ? '17:00' : `${wanted.slice(0, 3)}${String(second).padStart(2, '0')}`}`,
    );
  });

  it('puts 12 at night at the end of the named day', () => {
    expect(at(12, 'night')).toBe('available 2027-01-01 00:00');
    expect(at(12, 'evening', { minutePhrase: 'half' })).toBe('available 2027-01-01 00:30');
    expect(at(12, 'night', { minutePhrase: 'less_third' })).toBe('available 2026-12-31 23:40');
    expect(at(12, 'night', { relation: 'before' })).toBe('options 2026-12-31 23:30, 2026-12-31 23:40');
    expect(at(12, 'night', { relation: 'after' })).toBe('options 2027-01-01 00:00, 2027-01-01 00:10');
    expect(at(12, 'night', { relation: 'before', minutePhrase: 'half' })).toBe(
      'options 2027-01-01 00:10, 2027-01-01 00:20',
    );
  });

  it('makes a window of three hours, starting on its first minute and ending before its last', () => {
    expect(at(5, 'pm', { relation: 'after' })).toBe('options 2026-12-31 17:00, 2026-12-31 17:10');
    expect(at(5, 'pm', { relation: 'before' })).toBe('options 2026-12-31 16:40, 2026-12-31 16:50');
    expect(at(0, 'unspecified', { relation: 'before' })).toMatch(/^unavailable outside_hours/);
  });

  it('asks when both readings fit, and gives back the same words with a part', () => {
    const answer = answerTimes(calendar('2026-12-28 12:00'), [mona], {
      said: 'بكرة تسعة ونص',
      day: { kind: 'tomorrow' },
      time: { kind: 'clock', hour: 9, minutePhrase: 'half', part: 'unspecified', relation: 'at' },
    });
    expect(answer).toEqual({
      status: 'ambiguous',
      about: 'time',
      options: [
        {
          label: { ar: '9:30 صباحًا', en: '9:30 AM' },
          when: {
            said: 'بكرة تسعة ونص',
            day: { kind: 'tomorrow' },
            time: { kind: 'clock', hour: 9, minutePhrase: 'half', part: 'am', relation: 'at' },
          },
        },
        {
          label: { ar: '9:30 مساءً', en: '9:30 PM' },
          when: {
            said: 'بكرة تسعة ونص',
            day: { kind: 'tomorrow' },
            time: { kind: 'clock', hour: 9, minutePhrase: 'half', part: 'pm', relation: 'at' },
          },
        },
      ],
    });
  });

  it('drops the reading that has passed today', () => {
    expect(ask('2026-12-28 12:00', { kind: 'today' }, clock(9))).toBe('available 2026-12-28 21:00');
  });

  it('does not ask about the time on a closed day', () => {
    expect(ask('2026-12-28 12:00', { kind: 'exact_date', date: '2027-01-01' }, clock(9))).toMatch(
      /^unavailable doctor_off/,
    );
  });

  it('asks about windows too', () => {
    // After 9 fits the morning and the evening.
    expect(ask('2026-12-28 12:00', { kind: 'tomorrow' }, clock(9, 'unspecified', { relation: 'after' }))).toBe(
      'ambiguous time am, pm',
    );
  });
});

describe('periods and prayers', () => {
  it.each([
    [{ kind: 'period', period: 'noon' }, 'options 2026-12-29 12:00, 2026-12-29 12:30'],
    [{ kind: 'period', period: 'evening' }, 'options 2026-12-29 17:30, 2026-12-29 18:00'],
    [{ kind: 'period', period: 'night' }, 'options 2026-12-29 20:00, 2026-12-29 20:30'],
    [{ kind: 'prayer', prayer: 'dhuhr', relation: 'after' }, 'options 2026-12-29 12:00, 2026-12-29 12:30'],
    [{ kind: 'prayer', prayer: 'dhuhr', relation: 'before' }, 'options 2026-12-29 10:30, 2026-12-29 11:30'],
    [{ kind: 'prayer', prayer: 'isha', relation: 'after' }, 'options 2026-12-29 18:30, 2026-12-29 19:00'],
  ] as [TimeWords, string][])('%j', (time, expected) => {
    expect(ask('2026-12-28 12:00', { kind: 'tomorrow' }, time)).toBe(expected);
  });
});

describe('several doctors', () => {
  const karim = doctors[1]!;

  it('gives the reason closest to being free', () => {
    // Tuesday: Karim is off. 17:00 with Mona is taken.
    expect(ask('2026-12-28 12:00', { kind: 'tomorrow' }, clock(5, 'pm'), [karim, mona])).toMatch(/^unavailable taken/);
  });

  it('offers the doctor with the lower position when both are free', () => {
    const answer = answerTimes(calendar('2026-12-28 12:00'), [mona, karim], {
      said: 'x',
      day: { kind: 'exact_date', date: '2027-01-04' },
      time: clock(6, 'pm'),
    });
    expect(answer.status === 'available' && answer.slots.map((slot) => slot.doctor.id)).toEqual(['mona']);
  });

  it('never offers the same time twice', () => {
    expect(
      ask('2026-12-28 12:00', { kind: 'exact_date', date: '2027-01-04' }, { kind: 'period', period: 'evening' }, [
        mona,
        karim,
      ]),
    ).toBe('options 2027-01-04 17:00, 2027-01-04 17:30');
  });
});

describe('summer time', () => {
  const night: Doctor = { ...added, hours: [{ weekday: 5, start: 0, end: 180 }] };

  it('offers no start inside the hour that does not exist', () => {
    const friday = { kind: 'exact_date', date: '2027-04-30' } as const;
    const quiet = { holidays: new Set<string>(), booked: [] };
    expect(ask('2027-04-28 12:00', friday, { kind: 'any' }, [night], quiet)).toBe(
      'options 2027-04-30 01:00, 2027-04-30 01:30',
    );
    expect(ask('2027-04-28 12:00', friday, clock(0, 'am', { minute: 30 }), [night], quiet)).toMatch(
      /^unavailable not_a_start_time/,
    );
  });
});
