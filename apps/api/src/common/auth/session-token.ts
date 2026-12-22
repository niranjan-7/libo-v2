import { ForbiddenException } from '@nestjs/common';
import { CookieOptions } from 'express';
import * as jwt from 'jsonwebtoken';
import { AuthenticatedUser } from '../decorators/current-user.decorator';

export const AUTH_COOKIE_NAME = 'auth_token';

/**
 * Header the web app sends on every request. Browsers only let a page attach a
 * custom header cross-origin after a CORS preflight, and CORS is restricted to
 * CORS_ORIGIN, so its presence proves the request came from our own frontend.
 */
export const CSRF_HEADER = 'x-requested-with';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface ExtractedToken {
  token: string;
  source: 'header' | 'cookie';
}

/** Bearer header first (API clients, Swagger, tests), then the HttpOnly session cookie (browser). */
export function extractSessionToken(request: any): ExtractedToken | null {
  const authHeader = request.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, source: 'header' };
  }
  const cookieToken = request.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return null;
}

/**
 * Cookies are sent automatically by the browser, so a state-changing request
 * authenticated by cookie must also prove it came from our frontend.
 * Bearer-token requests are not exposed to CSRF (another site can't read or attach the token).
 */
export function assertCsrfSafe(request: any, extracted: ExtractedToken): void {
  if (extracted.source !== 'cookie') return;
  const method = String(request.method || 'GET').toUpperCase();
  if (SAFE_METHODS.has(method)) return;
  const marker = request.headers?.[CSRF_HEADER];
  if (typeof marker !== 'string' || marker.trim() === '') {
    throw new ForbiddenException('Missing X-Requested-With header on a cookie-authenticated request');
  }
}

export type SessionClaims = Pick<AuthenticatedUser, 'userId' | 'sessionId'>;

/** Only checks the signature: whether the session is still open is for `findSession` to say. */
export function verifySessionToken(token: string, secret: string): SessionClaims {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { sub?: string; sid?: string; kiosk?: string };
  // A device in kiosk mode is nobody's session: only the kiosk's own routes take its token.
  if (payload.kiosk || !payload.sub || !payload.sid) throw new Error('Not a user session');
  return { userId: payload.sub, sessionId: payload.sid };
}

/** The session cookie's settings; without a lifetime, for clearing it. */
export const sessionCookie = (days?: number): CookieOptions => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
  ...(days ? { maxAge: days * 24 * 60 * 60 * 1000 } : {}),
});

/** How long a device stays in kiosk mode before a librarian has to turn it on again. */
export const KIOSK_DAYS = 90;

export interface KioskClaims {
  kioskId: string;
  organizationId: string;
}

export const signKioskToken = ({ kioskId, organizationId }: KioskClaims, secret: string): string =>
  jwt.sign({ kiosk: kioskId, org: organizationId }, secret, { expiresIn: `${KIOSK_DAYS}d` });

export function verifyKioskToken(token: string, secret: string): KioskClaims {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { kiosk?: string; org?: string };
  if (!payload.kiosk || !payload.org) throw new Error('Not a kiosk session');
  return { kioskId: payload.kiosk, organizationId: payload.org };
}
