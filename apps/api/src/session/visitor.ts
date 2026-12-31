import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/** The signed cookies. Each holds one random ID and nothing else (architecture, section 3). */

export const COOKIE = 'cvr_visitor';
const PATIENT_COOKIE = 'cvr_patient';
/** Goes into the signature, so that a visitor's cookie cannot be used as a patient's. */
const PATIENT = 'patient:';
const MAX_AGE_SECONDS = 2_592_000;

function sign(text: string, secret: string): string {
  return createHmac('sha256', secret).update(text).digest('base64url');
}

/** The visitor ID from a Cookie header, or null when there is none with a valid signature. */
export function readVisitor(cookieHeader: string | undefined, secret: string): string | null {
  return readSigned(cookieHeader, COOKIE, '', secret);
}

/** The account ID of the logged-in patient. The account can still be of another clinic copy. */
export function readPatient(cookieHeader: string | undefined, secret: string): string | null {
  return readSigned(cookieHeader, PATIENT_COOKIE, PATIENT, secret);
}

function readSigned(cookieHeader: string | undefined, cookie: string, purpose: string, secret: string): string | null {
  for (const pair of (cookieHeader ?? '').split(';')) {
    const [name, value] = pair.trim().split('=', 2);
    if (name !== cookie || !value) continue;
    const [id, signature] = value.split('.', 2);
    if (!id || !signature || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) continue;
    if (sameText(signature, sign(purpose + id, secret))) return id;
  }
  return null;
}

export function newVisitor(secret: string, production: boolean): { visitorId: string; setCookie: string } {
  const visitorId = randomUUID();
  const value = `${visitorId}.${sign(visitorId, secret)}`;
  return { visitorId, setCookie: setCookie(COOKIE, value, MAX_AGE_SECONDS, production) };
}

/** Logs a patient in, or out with null. */
export function patientCookie(accountId: string | null, secret: string, production: boolean): string {
  if (accountId === null) return setCookie(PATIENT_COOKIE, '', 0, production);
  return setCookie(PATIENT_COOKIE, `${accountId}.${sign(PATIENT + accountId, secret)}`, MAX_AGE_SECONDS, production);
}

function setCookie(name: string, value: string, maxAge: number, production: boolean): string {
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${production ? '; Secure' : ''}`;
}

/** Compares secrets without giving away how much of them matched. */
export function sameText(a: string, b: string): boolean {
  // Hashing first makes both the same length, which timingSafeEqual needs.
  const digest = (text: string): Buffer => createHmac('sha256', 'compare').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}
