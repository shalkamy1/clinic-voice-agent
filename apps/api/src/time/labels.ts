import { toWall, weekday, DAY_MINUTES } from './cairo';

export interface Label {
  ar: string;
  en: string;
}

const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_AR = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];
const MONTHS_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function dayLabel(date: string): Label {
  const month = Number(date.slice(5, 7)) - 1;
  const day = Number(date.slice(8, 10));
  return {
    ar: `${WEEKDAYS_AR[weekday(date)]} ${day} ${MONTHS_AR[month]}`,
    en: `${WEEKDAYS_EN[weekday(date)]} ${day} ${MONTHS_EN[month]}`,
  };
}

export function timeLabel(minuteOfDay: number): Label {
  const minute = Math.floor(minuteOfDay) % DAY_MINUTES;
  const hour = Math.floor(minute / 60);
  const digits = `${hour % 12 || 12}:${String(minute % 60).padStart(2, '0')}`;
  const partAr = hour < 12 ? 'صباحًا' : hour === 12 ? 'ظهرًا' : 'مساءً';
  return { ar: `${digits} ${partAr}`, en: `${digits} ${hour < 12 ? 'AM' : 'PM'}` };
}

export function momentLabel(instant: number): Label {
  const wall = toWall(instant);
  const day = dayLabel(wall.date);
  const time = timeLabel(wall.minute);
  return { ar: `${day.ar} الساعة ${time.ar}`, en: `${day.en} at ${time.en}` };
}
