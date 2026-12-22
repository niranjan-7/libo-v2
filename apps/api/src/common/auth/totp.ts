import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'crypto';

/** Codes from an authenticator app (RFC 6238: SHA-1, 6 digits, every 30 seconds). */
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase32(bytes: Buffer): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((five) => ALPHABET[parseInt(five.padEnd(5, '0'), 2)]).join('');
}

export function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export const newTotpSecret = (): string => toBase32(randomBytes(20));

export const totpStep = (at = Date.now()): number => Math.floor(at / 1000 / STEP_SECONDS);

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, allowing for a clock half a minute out, or null. A step works only once. */
export function matchTotp(secret: string, code: string, lastUsedStep: number, at = Date.now()): number | null {
  const now = totpStep(at);
  return [now, now - 1, now + 1].find((step) => step > lastUsedStep && totpCode(secret, step) === code) ?? null;
}

/** What an authenticator app reads from the QR code. */
export const totpUri = (secret: string, email: string): string =>
  `otpauth://totp/${encodeURIComponent(`Library Platform:${email}`)}?${new URLSearchParams({ secret, issuer: 'Library Platform' })
    .toString()
    .replace(/\+/g, '%20')}`;

/** Ten codes like K7QM2-XR4TD, each good for one sign-in without the app. */
export const newRecoveryCodes = (): string[] =>
  Array.from({ length: 10 }, () => toBase32(randomBytes(7)).slice(0, 10).replace(/^(.{5})/, '$1-'));

/** They are long and random, so a plain hash can't be guessed back. */
export const hashRecoveryCode = (code: string): string =>
  createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

const keyFrom = (secret: string) => Buffer.from(hkdfSync('sha256', secret, '', 'two-factor-secrets', 32));

/** Someone who gets hold of the database alone can't make codes from it. */
export function encryptSecret(plain: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(key), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function decryptSecret(stored: string, key: string): string {
  const bytes = Buffer.from(stored, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(key), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
