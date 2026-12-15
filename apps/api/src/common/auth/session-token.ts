import { ForbiddenException } from '@nestjs/common';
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

export function verifySessionToken(token: string, secret: string): AuthenticatedUser {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] }) as { sub: string; email: string };
  return { userId: payload.sub, email: payload.email };
}
