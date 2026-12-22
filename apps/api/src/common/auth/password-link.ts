import { createHash, randomBytes } from 'crypto';

export const LINK_MINUTES = 60;

/** Only this is stored, so the database alone can't be used to replace a password. */
export const hashLinkToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** The token is after the #, so it never reaches a server's or proxy's log when the link is opened. */
export function newPasswordLink(webAddress = 'http://localhost:5173'): { href: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { href: new URL(`/reset-password#${token}`, webAddress).href, tokenHash: hashLinkToken(token) };
}
