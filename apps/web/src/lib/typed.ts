import { isDate } from './time';
import { clock } from './words';

/**
 * Dates, times and prices are typed into plain text fields. The browser's own number, date and time
 * fields write their digits in the browser's language, and docs/DESIGN.md wants 0 to 9 everywhere.
 */
const latinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));

/** What is in the field, after turning Arabic digits into 0 to 9 without moving the cursor. */
export function typedText(input: HTMLInputElement): string {
  const text = latinDigits(input.value);
  if (text !== input.value) {
    const cursor = input.selectionStart;
    input.value = text;
    input.setSelectionRange(cursor, cursor);
  }
  return text;
}

/** Turns typed text into the value of the API and back. Text that means nothing stays as it is. */
export interface Format {
  read: (text: string) => string | null;
  write: (value: string) => string;
}

export const dateFormat: Format = {
  read: (text) => {
    const found = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim());
    if (!found) return null;
    const date = `${found[3]}-${found[2]!.padStart(2, '0')}-${found[1]!.padStart(2, '0')}`;
    return isDate(date) ? date : null;
  },
  write: (value) => (isDate(value) ? value.split('-').reverse().join('/') : value),
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (text: string) => TIME.test(text);

export const timeFormat: Format = {
  /** `9:00 ص`, `5:30 م`, `5 م` and `17:30`. Without ص or م it is read on the 24 hour clock. */
  read: (text) => {
    const found = /^(\d{1,2})(?::(\d{2}))?\s*([صم])?$/.exec(text.trim());
    if (!found) return null;
    const hour = Number(found[1]);
    const half = found[3];
    if (half && (hour < 1 || hour > 12)) return null;
    const time = `${String(half ? (hour % 12) + (half === 'م' ? 12 : 0) : hour).padStart(2, '0')}:${found[2] ?? '00'}`;
    return isTime(time) ? time : null;
  },
  write: (value) => (isTime(value) ? clock(value) : value),
};

export const MOST_EGP = 1_000_000;
/** Whole pounds become a number. Anything else stays as text, so that it can be seen and corrected. */
export const readPrice = (text: string): number | string => (/^\d{1,9}$/.test(text.trim()) ? Number(text) : text);
export const isPrice = (value: unknown) => typeof value === 'number' && value >= 0 && value <= MOST_EGP;
