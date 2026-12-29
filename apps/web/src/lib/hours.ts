import type { WeekdayRange } from '@/api/types';
import { isTime } from './typed';
import { WEEK } from './words';

/** One message for each weekday that has a problem. The API checks the same rules. */
export function hoursProblems(hours: WeekdayRange[]): Record<number, string> {
  const problems: Record<number, string> = {};
  for (const weekday of WEEK) {
    const ranges = hours
      .filter((range) => range.weekday === weekday)
      .sort((a, b) => a.start.localeCompare(b.start));
    if (ranges.some(({ start, end }) => !isTime(start) || !isTime(end))) {
      problems[weekday] = 'اكتب بداية ونهاية كل فترة زي 9:00 ص أو 5:30 م، أو امسحها.';
    } else if (ranges.some(({ end }) => end === '00:00')) {
      problems[weekday] = 'لو الشغل لحد نص الليل، اكتب النهاية 11:59 م.';
    } else if (ranges.some(({ start, end }) => end <= start)) {
      problems[weekday] = 'نهاية الفترة لازم تكون بعد بدايتها.';
    } else if (ranges.some((range, index) => index > 0 && range.start < ranges[index - 1]!.end)) {
      problems[weekday] = 'الفترات داخلة في بعض. غيّر واحدة منها.';
    }
  }
  return problems;
}
