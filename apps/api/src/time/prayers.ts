import { CalculationMethod, Coordinates, PrayerTimes } from 'adhan';
import { toWall } from './cairo';

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type Prayer = (typeof PRAYERS)[number];

const CAIRO = new Coordinates(30.0444, 31.2357);

/** Minutes after midnight in Cairo for the five prayers on a date. */
export function prayerMinutes(date: string): Record<Prayer, number> {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  // adhan reads the date from the computer's own time zone fields, so they are set, not an instant.
  const localFields = new Date(year, month - 1, day);
  const times = new PrayerTimes(CAIRO, localFields, CalculationMethod.Egyptian());
  const minute = (prayer: Prayer): number => toWall(times[prayer].getTime()).minute;
  return {
    fajr: minute('fajr'),
    dhuhr: minute('dhuhr'),
    asr: minute('asr'),
    maghrib: minute('maghrib'),
    isha: minute('isha'),
  };
}
