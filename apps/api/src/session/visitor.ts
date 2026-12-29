import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/** The signed cookie that holds a random visitor ID and nothing else (architecture, section 3). */

export const COOKIE = 'cvr_visitor';
const MAX_AGE_SECONDS = 2_592_000;

function sign(visitorId: string, secret: string): string {
  return createHmac('sha256', secret).update(visitorId).digest('base64url');
}

/** The visitor ID from a Cookie header, or null when there is none with a valid signature. */
export function readVisitor(cookieHeader: string | undefined, secret: string): string | null {
  for (const pair of (cookieHeader ?? '').split(';')) {
    const [name, value] = pair.trim().split('=', 2);
    if (name !== COOKIE || !value) continue;
    const [visitorId, signature] = value.split('.', 2);
    if (!visitorId || !signature || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(visitorId)) continue;
    if (sameText(signature, sign(visitorId, secret))) return visitorId;
  }
  return null;
}

export function newVisitor(secret: string, production: boolean): { visitorId: string; setCookie: string } {
  const visitorId = randomUUID();
  const value = `${visitorId}.${sign(visitorId, secret)}`;
  const secure = production ? '; Secure' : '';
  return {
    visitorId,
    setCookie: `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SECONDS}${secure}`,
  };
}

/** Compares secrets without giving away how much of them matched. */
export function sameText(a: string, b: string): boolean {
  // Hashing first makes both the same length, which timingSafeEqual needs.
  const digest = (text: string): Buffer => createHmac('sha256', 'compare').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}
