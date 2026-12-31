import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const LENGTH = 32;

function hash(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Phones and computers write the same letter in different ways.
    scrypt(password.normalize('NFKC'), salt, LENGTH, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await hash(password, salt)).toString('base64url')}`;
}

/** Takes as long without a saved password, so that the time does not say which numbers have an account. */
export async function isPassword(password: string, saved: string | undefined): Promise<boolean> {
  const [salt = '', key = ''] = (saved ?? '').split('.');
  const found = await hash(password, Buffer.from(salt, 'base64url'));
  const expected = Buffer.from(key, 'base64url');
  return expected.length === LENGTH && timingSafeEqual(found, expected);
}
