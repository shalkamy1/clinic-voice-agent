import { describe, expect, test } from 'vitest';
import { ApiError } from '@/api/client';
import type { Appointment, Doctor, Schedule } from '@/api/types';
import { buildBook, summarise } from '@/lib/book';
import { hoursProblems } from '@/lib/hours';
import { addDays, cairoTime, isDate } from '@/lib/time';
import { dateFormat, isPrice, readPrice, timeFormat } from '@/lib/typed';
import { ago, appointmentsWord, clock, count, dayLabel, dueWords, errorWords } from '@/lib/words';

const doctor = (id: string, appointmentMinutes: number, active = true): Doctor => ({
  id, nameAr: id, nameEn: id, specialty: 'general', appointmentMinutes, active,
});
const booking = (doctorId: string, start: string, end: string, date = '2026-12-28'): Appointment => ({
  patientId: 'p', id: `${doctorId}-${start}`, doctorId, doctorNameAr: '', doctorNameEn: '', patientName: 'أحمد سمير',
  patientPhone: '01000000001', startsAt: `${date}T${start}:00+02:00`,
  endsAt: `${end === '00:00' ? addDays(date, 1) : date}T${end}:00+02:00`, status: 'booked', attendance: null, source: 'seed',
});
const day = (...doctors: Schedule['doctors']): Schedule => ({ date: '2026-12-28', holiday: null, doctors });
const kinds = (book: ReturnType<typeof buildBook>, column = 0) =>
  book!.columns[column]!.entries.map(({ entry }) => `${clock(entry.start)} ${entry.kind}`);

describe('time', () => {
  test('now is read in Cairo, in winter and in summer', () => {
    expect(cairoTime(Date.parse('2026-12-28T22:30:00Z'))).toEqual({ date: '2026-12-29', time: '00:30' });
    expect(cairoTime(Date.parse('2026-06-28T21:30:00Z'))).toEqual({ date: '2026-06-29', time: '00:30' });
  });
  test('days are added on the calendar, across the change to summer time', () => {
    expect(addDays('2026-04-23', 1)).toBe('2026-04-24');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  test('only real dates are taken from the address', () => {
    expect(isDate('2026-02-28')).toBe(true);
    for (const wrong of ['2026-02-30', '2026-13-01', 'x', '', null]) expect(isDate(wrong)).toBe(false);
  });
});

describe('words', () => {
  test('clock', () => {
    expect([clock('00:05'), clock('12:00'), clock('17:30')]).toEqual(['12:05 ص', '12:00 م', '5:30 م']);
  });
  test('Arabic counting', () => {
    expect([0, 1, 2, 3, 10, 11, 100, 103].map((n) => count(n, appointmentsWord))).toEqual([
      'مفيش مواعيد', 'ميعاد واحد', 'ميعادين', '3 مواعيد', '10 مواعيد', '11 ميعاد', '100 ميعاد', '103 مواعيد',
    ]);
  });
  test('day and age', () => {
    expect(dayLabel('2026-12-28')).toBe('الاتنين 28 ديسمبر');
    const now = Date.parse('2026-12-28T12:00:00+02:00');
    expect(ago('2026-12-28T11:57:10+02:00', now)).toBe('من دقيقتين');
    expect(ago('2026-12-28T12:00:20+02:00', now)).toBe('دلوقتي');
  });
  test('when a task is due', () => {
    const due = (date: string) => dueWords(date, '2026-12-31');
    expect([due('2026-12-31'), due('2027-01-01'), due('2027-01-02'), due('2026-12-30')]).toEqual([
      'النهارده', 'بكرة', 'السبت 2 يناير', 'متأخرة من الأربع 30 ديسمبر',
    ]);
  });
  test('a taken time says why and what to do', () => {
    expect(errorWords(new ApiError('slot_unavailable', { reason: 'holiday' }))).toBe('العيادة إجازة في اليوم ده. اختار وقت تاني.');
  });
});

describe('the book', () => {
  const noon = { date: '2026-12-28', time: '12:00' };

  test('doctors with different lengths share lines, and every line has something', () => {
    const book = buildBook(
      day(
        { doctor: doctor('a', 30), hours: [{ start: '16:00', end: '17:00' }], appointments: [] },
        { doctor: doctor('b', 20), hours: [{ start: '16:00', end: '17:00' }], appointments: [booking('b', '16:20', '16:40')] },
      ),
      noon,
    )!;
    expect(book.lines.map(clock)).toEqual(['4:00 م', '4:20 م', '4:30 م', '4:40 م']);
    expect(book.columns[0]!.entries.map(({ row, rows }) => [row, rows])).toEqual([[0, 2], [2, 2]]);
    expect(kinds(book, 1)).toEqual(['4:00 م free', '4:20 م appointment', '4:40 م free']);
  });
  test('the past cannot be booked, and now is marked', () => {
    const book = buildBook(day({ doctor: doctor('a', 60), hours: [{ start: '11:00', end: '14:00' }], appointments: [] }), noon)!;
    expect(kinds(book)).toEqual(['11:00 ص empty', '12:00 م empty', '1:00 م free']);
    expect(book.nowLine).toBe(1);
  });
  test('breaks, time after work and a rest too short to book', () => {
    const book = buildBook(
      day(
        { doctor: doctor('a', 30), hours: [{ start: '13:00', end: '13:45' }, { start: '15:00', end: '15:30' }], appointments: [] },
        { doctor: doctor('b', 60), hours: [{ start: '13:00', end: '17:00' }], appointments: [] },
      ),
      noon,
    );
    expect(kinds(book)).toEqual(['1:00 م free', '1:30 م empty', '1:45 م closed', '3:00 م free', '3:30 م closed']);
  });
  test('the words about closed hours keep the real hours around appointments that were kept', () => {
    const hours = [{ start: '18:00', end: '19:00' }, { start: '20:00', end: '21:00' }];
    const kept = [booking('a', '16:30', '17:00'), booking('a', '19:15', '19:45'), booking('a', '22:00', '22:30')];
    const book = buildBook(
      day(
        { doctor: doctor('a', 60), hours, appointments: kept },
        { doctor: doctor('b', 60), hours: [{ start: '16:00', end: '23:00' }], appointments: [] },
      ),
      noon,
    )!;
    const closed = book.columns[0]!.entries.flatMap(({ entry }) =>
      entry.kind === 'closed' && entry.edge !== 'all_day' ? [[clock(entry.start), entry.edge, clock(entry.workAt)]] : [],
    );
    expect(closed).toEqual([
      ['4:00 م', 'before', '6:00 م'],
      ['5:00 م', 'before', '6:00 م'],
      ['7:00 م', 'between', '8:00 م'],
      ['7:45 م', 'between', '8:00 م'],
      ['9:00 م', 'after', '9:00 م'],
      ['10:30 م', 'after', '9:00 م'],
    ]);
  });
  test('two ranges that touch have no break between them', () => {
    const hours = [{ start: '16:00', end: '16:20' }, { start: '16:20', end: '16:40' }];
    expect(kinds(buildBook(day({ doctor: doctor('a', 30), hours, appointments: [] }), noon))).toEqual(['4:00 م empty', '4:20 م empty']);
  });
  test('appointments stay visible after the hours change, and until midnight', () => {
    const late = day({ doctor: doctor('a', 30), hours: [], appointments: [booking('a', '23:30', '00:00')] });
    expect(kinds(buildBook(late, noon))).toEqual(['11:30 م appointment']);
  });
  test('nothing can be booked with a stopped doctor or after 60 days', () => {
    const hours = [{ start: '16:00', end: '16:30' }];
    expect(kinds(buildBook(day({ doctor: doctor('a', 30, false), hours, appointments: [] }), noon))).toEqual(['4:00 م empty']);
    const far = { ...day({ doctor: doctor('a', 30), hours, appointments: [] }), date: '2027-02-27' };
    expect(kinds(buildBook(far, noon))).toEqual(['4:00 م empty']);
    expect(kinds(buildBook({ ...far, date: '2027-02-26' }, noon))).toEqual(['4:00 م free']);
  });
  test('a day off has no book, and one doctor can be shown alone', () => {
    expect(buildBook(day({ doctor: doctor('a', 30), hours: [], appointments: [] }), noon)).toBeNull();
    const both = day(
      { doctor: doctor('a', 30), hours: [{ start: '16:00', end: '17:00' }], appointments: [] },
      { doctor: doctor('b', 30), hours: [{ start: '18:00', end: '19:00' }], appointments: [] },
    );
    expect(buildBook(both, noon, 'b')!.lines).toEqual([18 * 60, 18.5 * 60]);
  });
  test('the sentence above it counts the day and names the next one only today', () => {
    const some = day({ doctor: doctor('a', 30), hours: [], appointments: [booking('a', '11:00', '11:30'), booking('a', '16:00', '16:30')] });
    expect(summarise(some, noon)).toMatchObject({ total: 2, next: { id: 'a-16:00' } });
    expect(summarise(some, { date: '2026-12-27', time: '10:00' }).next).toBeNull();
  });
});

test('working hours', () => {
  const range = (start: string, end: string, weekday = 0) => ({ weekday, start, end });
  expect(hoursProblems([range('09:00', '14:00'), range('14:00', '17:00'), range('09:00', '10:00', 1)])).toEqual({});
  expect(Object.keys(hoursProblems([range('09:00', '14:00'), range('13:00', '17:00')]))).toEqual(['0']);
  expect(hoursProblems([range('17:00', '00:00', 3)])[3]).toContain('11:59');
  expect(Object.keys(hoursProblems([range('', '10:00', 2), range('10:00', '10:00', 4)]))).toEqual(['2', '4']);
});

describe('typed text', () => {
  test('times', () => {
    const read = ['9:00 ص', '5:30 م', '5م', '12 ص', '12:00 م', '17:30', '9'].map(timeFormat.read);
    expect(read).toEqual(['09:00', '17:30', '17:00', '00:00', '12:00', '17:30', '09:00']);
    for (const wrong of ['', '24:00', '9:60', '13:00 م', '0 ص', '9:5', 'x']) expect(timeFormat.read(wrong)).toBeNull();
    for (const time of ['00:00', '09:05', '12:00', '23:59']) expect(timeFormat.read(timeFormat.write(time))).toBe(time);
  });
  test('dates are day, month, year', () => {
    expect(['30/12/2026', '1-2-2027'].map(dateFormat.read)).toEqual(['2026-12-30', '2027-02-01']);
    for (const wrong of ['', '30/12', '31/2/2027', '2026/12/30']) expect(dateFormat.read(wrong)).toBeNull();
    expect(dateFormat.write('2026-12-30')).toBe('30/12/2026');
    expect(dateFormat.write('30/1')).toBe('30/1');
  });
  test('prices are whole pounds from 0 to a million', () => {
    expect(['300', '0', '1000000'].map((text) => isPrice(readPrice(text)))).toEqual([true, true, true]);
    for (const wrong of ['', '-5', '12.5', '1000001', 'x']) expect(isPrice(readPrice(wrong))).toBe(false);
  });
});
