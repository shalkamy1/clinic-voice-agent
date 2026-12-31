import { nameMatches } from '../src/booking/names';
import { openingHours } from '../src/settings/settings';
import { addDays, formatInstant, fromWall, isDate, parseInstant, toWall, weekday } from '../src/time/cairo';
import { dayLabel, momentLabel, timeLabel } from '../src/time/labels';
import { prayerMinutes } from '../src/time/prayers';
import { readPhone, storable } from '../src/validation';

const read = (text: string): number => parseInstant(text)!;

describe('Cairo time', () => {
  it('writes instants with the Cairo offset of that date, whatever offset came in', () => {
    expect(formatInstant(read('2026-12-29T15:30:00Z'))).toBe('2026-12-29T17:30:00+02:00');
    expect(formatInstant(read('2026-06-29T14:30:00Z'))).toBe('2026-06-29T17:30:00+03:00');
    expect(formatInstant(read('2026-12-29T10:30:00-05:00'))).toBe('2026-12-29T17:30:00+02:00');
  });

  it('refuses instants without an offset and dates that do not exist', () => {
    for (const text of ['2026-12-29', '2026-12-29T17:30:00', '2026-02-30T10:00:00Z', 'tomorrow', '2026-12-29T17:30Z']) {
      expect(parseInstant(text)).toBeNull();
    }
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('0000-01-01')).toBe(false);
  });

  it('converts wall time on both sides of the summer time changes of 2027', () => {
    // Clocks go forward at 00:00 on Friday 30 April and back at 24:00 on Thursday 28 October.
    expect(formatInstant(fromWall('2027-04-29', 9 * 60))).toBe('2027-04-29T09:00:00+02:00');
    expect(formatInstant(fromWall('2027-04-30', 9 * 60))).toBe('2027-04-30T09:00:00+03:00');
    expect(toWall(fromWall('2027-04-30', 30)).minute).toBe(90);
    expect(formatInstant(fromWall('2027-10-28', 22 * 60))).toBe('2027-10-28T22:00:00+03:00');
    expect(formatInstant(fromWall('2027-10-28', 23 * 60))).toBe('2027-10-28T23:00:00+03:00');
    expect(formatInstant(fromWall('2027-10-29', 9 * 60))).toBe('2027-10-29T09:00:00+02:00');
  });

  it('counts dates and weekdays without a time zone', () => {
    expect(addDays('2026-12-28', 4)).toBe('2027-01-01');
    expect(weekday('2026-12-27')).toBe(0);
    expect(fromWall('2026-12-28', 1470)).toBe(read('2026-12-29T00:30:00+02:00'));
  });
});

describe('labels', () => {
  it('writes the texts of section 6.5', () => {
    const label = momentLabel(read('2026-12-29T17:30:00+02:00'));
    expect(label).toEqual({ ar: 'الثلاثاء 29 ديسمبر الساعة 5:30 مساءً', en: 'Tuesday 29 December at 5:30 PM' });
    expect(dayLabel('2027-01-07')).toEqual({ ar: 'الخميس 7 يناير', en: 'Thursday 7 January' });
  });

  it.each([
    [0, '12:00 صباحًا', '12:00 AM'],
    [719, '11:59 صباحًا', '11:59 AM'],
    [720, '12:00 ظهرًا', '12:00 PM'],
    [779, '12:59 ظهرًا', '12:59 PM'],
    [780, '1:00 مساءً', '1:00 PM'],
  ])('minute %i of the day', (minute, ar, en) => {
    expect(timeLabel(minute)).toEqual({ ar, en });
  });
});

it('works out sunset as the contract says', () => {
  expect(prayerMinutes('2026-12-29').maghrib).toBe(17 * 60 + 4);
  expect(prayerMinutes('2026-06-29').maghrib).toBe(20 * 60);
});

describe('phones', () => {
  it.each([
    '01012345678',
    '+20 101 234 5678',
    '0020-101-234-5678',
    '201012345678',
    '(010) 1234 5678',
    '٠١٠١٢٣٤٥٦٧٨',
    '۰۱۰۱۲۳۴۵۶۷۸',
    '010–1234—5678',
  ])('cleans %s', (input) => {
    expect(readPhone(input)).toBe('01012345678');
  });

  it.each(['', '0101234567', '010123456789', '01312345678', '0223456789', '+2010123', 'abc', '+44 7911 123456'])(
    'refuses "%s"',
    (input) => {
      expect(readPhone(input)).toBeNull();
    },
  );
});

describe('names', () => {
  it.each([
    ['أحمد', 'أحمد سمير', true],
    ['احمد سمير', 'أحمد سمير', true],
    ['سمير', 'أحمد سمير', false],
    ['أحمد خالد', 'أحمد سمير', false],
    ['فاطمه', 'فاطمة حسن', true],
    ['هدي مصطفي', 'هدى مصطفى', true],
    ['أَحْمَد', 'أحمد سمير', true],
    ['محمـــد', 'محمد علي', true],
    ['حسن الله', 'حسن عبد الله', true],
    ['حسن الله عبد', 'حسن عبد الله', false],
    ['أحمد أحمد', 'أحمد سمير', false],
    ['AHMED', 'Ahmed Samir', true],
    ['ـــ', 'أحمد سمير', false],
  ])('"%s" against "%s"', (given, saved, matches) => {
    expect(nameMatches(given, saved)).toBe(matches);
  });
});

it('keeps only text that PostgreSQL can store', () => {
  expect(storable('a\u0000b\ud800c')).toBe('ab\ufffdc');
});

it('joins opening hours that touch or overlap', () => {
  expect(
    openingHours([
      { weekday: 1, start: 960, end: 1260 },
      { weekday: 1, start: 540, end: 840 },
      { weekday: 1, start: 1020, end: 1320 },
      { weekday: 0, start: 840, end: 900 },
      { weekday: 1, start: 840, end: 900 },
    ]),
  ).toEqual([
    { weekday: 0, start: 840, end: 900 },
    { weekday: 1, start: 540, end: 900 },
    { weekday: 1, start: 960, end: 1320 },
  ]);
});
