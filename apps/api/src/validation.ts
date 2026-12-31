import { Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { ApiError, validationFailed, type FieldProblem } from './errors';
import { isDate, parseInstant } from './time/cairo';

const MAX_REPORTED = 20;

/** Checks a value against a schema, or throws `validation_failed` with the wrong fields. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = result.error.issues.flatMap((issue): FieldProblem[] => {
    const path = issue.path.map(String);
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ path: [...path, key].join('.'), problem: 'Unknown field' }));
    }
    return [{ path: path.join('.'), problem: issue.message }];
  });
  throw validationFailed(...fields.slice(0, MAX_REPORTED));
}

@Injectable()
export class SchemaPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    return parse(this.schema, value);
  }
}

/**
 * PostgreSQL cannot store U+0000, and its JSON type also refuses half of a surrogate pair.
 */
export function storable(text: string): string {
  return text.replaceAll('\u0000', '').toWellFormed();
}

/** Unicode characters, not UTF-16 units and not bytes. */
export function characters(text: string): number {
  return [...text].length;
}

/** Text with a length in Unicode characters. */
export function text(min: number, max: number) {
  return z
    .string()
    .transform(storable)
    .refine((value) => characters(value) >= min && characters(value) <= max, `Must have ${min} to ${max} characters`);
}

export function trimmed(min: number, max: number) {
  return z
    .string()
    .transform((value) => storable(value).trim())
    .refine((value) => characters(value) >= min && characters(value) <= max, `Must have ${min} to ${max} characters`);
}

export const id = z.guid().transform((value) => value.toLowerCase());
export const personName = trimmed(2, 80);
export const label = trimmed(1, 120);
/** Only the length is checked here. `cleanPhone` gives `invalid_phone` for the rest. */
export const phoneInput = text(0, 30);
export const localDate = z.string().refine(isDate, 'Must be a real date written as YYYY-MM-DD');
/** Read as epoch milliseconds. */
export const instant = z.string().transform((value, context) => {
  const read = parseInstant(value);
  if (read !== null) return read;
  context.addIssue({ code: 'custom', message: 'Must be an RFC 3339 instant with an offset' });
  return z.NEVER;
});

export const idPipe = new SchemaPipe(id);

/** A number, or a part of one, as it is dialled inside Egypt. */
export function dialled(input: string): string {
  return storable(input)
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\s\p{Pd}\u2212()[\]{}]/gu, '')
    .replace(/^(?:\+20|0020|20(?=[0-9]{10}$))/, '0');
}

/** The saved form of an Egyptian mobile number, or null. */
export function readPhone(input: string): string | null {
  const cleaned = dialled(input);
  return /^01[0125][0-9]{8}$/.test(cleaned) ? cleaned : null;
}

export function cleanPhone(input: string): string {
  const phone = readPhone(input);
  if (phone === null) throw new ApiError('invalid_phone');
  return phone;
}
