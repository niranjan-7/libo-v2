import { createHash } from 'crypto';

/**
 * Privacy and grouping helpers for error monitoring. Nothing here touches the
 * database, so it is unit-tested on its own.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?/g;
/** Long opaque strings: API keys, session ids, reset tokens. */
const LONG_SECRET = /\b[A-Za-z0-9_-]{32,}\b/g;
const QUERY_STRING = /\?[^\s)"']*/g;
const UUID_EXACT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export const MAX_MESSAGE = 1000;
export const MAX_STACK = 8000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Removes emails, tokens and query strings (which can carry either) before anything is stored. */
export function scrub(text: string | null | undefined, max = MAX_MESSAGE): string {
  if (!text) return '';
  const cleaned = String(text)
    .replace(BEARER, '$1 [token]')
    .replace(JWT, '[token]')
    .replace(EMAIL, '[email]')
    .replace(QUERY_STRING, '')
    // Ids (UUIDs) aren't secret and help debugging; other long opaque strings are dropped.
    .replace(LONG_SECRET, (m) => (UUID_EXACT.test(m) ? m : '[redacted]'));
  return clip(cleaned, max);
}

/** A page path with ids replaced, e.g. /l/:id/catalog/:id, so one broken page is one group. */
export function normalizePath(path: string | null | undefined): string | null {
  if (!path) return null;
  return clip(scrub(path.split(/[?#]/)[0]).replace(UUID, ':id').replace(/\/\d+(?=\/|$)/g, '/:n'), 300);
}

/** The first stack frame that is the app's own code, without line/column or build hashes. */
export function topFrame(stack: string | null | undefined): string {
  if (!stack) return '';
  const frames = stack
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at ') || /@/.test(l));
  const own = frames.find((f) => !/node_modules|node:internal|\(internal\//.test(f)) ?? frames[0] ?? '';
  return own
    .replace(/:\d+(:\d+)?\)?$/, '')
    .replace(/https?:\/\/[^/\s]+/g, '')
    .replace(/-[A-Za-z0-9_-]{8}\.(js|mjs|css)\b/g, '.$1');
}

/** Same kind of error at the same place = same fingerprint; ids and numbers in the message don't matter. */
export function fingerprint(source: string, name: string, message: string, stack: string | null | undefined): string {
  const normalized = message.replace(UUID, '<id>').replace(/\d+/g, '<n>').slice(0, 300);
  return createHash('sha256')
    .update([source, name, normalized, topFrame(stack)].join('|'))
    .digest('hex')
    .slice(0, 40);
}
