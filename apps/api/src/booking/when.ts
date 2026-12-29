import { z } from 'zod';
import { PRAYERS } from '../time/prayers';
import { localDate, text } from '../validation';

/** The words a caller used for a day and a time (section 6). */

const count = (max: number) => z.int().min(1).max(max);
const relation = z.enum(['at', 'after', 'before']);

/** The most days each month can have, from January. */
const LONGEST = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const dayWords = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['today', 'tomorrow', 'day_after_tomorrow']) }),
  z.strictObject({ kind: z.literal('any') }),
  z.strictObject({ kind: z.literal('in_days'), count: count(60) }),
  z.strictObject({ kind: z.literal('in_weeks'), count: count(8) }),
  z.strictObject({
    kind: z.literal('weekday'),
    weekday: z.int().min(0).max(6),
    which: z.enum(['unspecified', 'this', 'next', 'after_next']),
  }),
  z
    .strictObject({ kind: z.literal('month_day'), day: count(31), month: count(12).optional() })
    .refine(({ day, month }) => month === undefined || day <= LONGEST[month - 1]!, {
      path: ['day'],
      error: 'This date never exists',
    }),
  z.strictObject({ kind: z.literal('exact_date'), date: localDate }),
]);

export const MINUTE_PHRASES = {
  five: 5,
  ten: 10,
  quarter: 15,
  third: 20,
  half_less_five: 25,
  half: 30,
  half_plus_five: 35,
  less_third: -20,
  less_quarter: -15,
  less_ten: -10,
  less_five: -5,
} as const;
type MinutePhrase = keyof typeof MINUTE_PHRASES;

export const timeWords = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('any') }),
  z
    .strictObject({
      kind: z.literal('clock'),
      hour: z.int().min(0).max(23),
      minute: z.int().min(0).max(59).optional(),
      minutePhrase: z.enum(Object.keys(MINUTE_PHRASES) as [MinutePhrase, ...MinutePhrase[]]).optional(),
      part: z.enum(['unspecified', 'am', 'pm', 'dawn', 'morning', 'noon', 'afternoon', 'evening', 'night']),
      relation,
    })
    .refine((time) => time.minute === undefined || time.minutePhrase === undefined, {
      path: ['minutePhrase'],
      error: 'Send minute or minutePhrase, not both',
    }),
  z.strictObject({ kind: z.literal('prayer'), prayer: z.enum(PRAYERS), relation }),
  z.strictObject({ kind: z.literal('period'), period: z.enum(['morning', 'noon', 'afternoon', 'evening', 'night']) }),
]);

export const when = z.strictObject({ said: text(1, 200), day: dayWords, time: timeWords });

export type DayWords = z.output<typeof dayWords>;
export type TimeWords = z.output<typeof timeWords>;
export type ClockWords = Extract<TimeWords, { kind: 'clock' }>;
export type When = z.output<typeof when>;
