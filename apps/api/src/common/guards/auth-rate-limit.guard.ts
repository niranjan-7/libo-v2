import { Injectable } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const DEFAULT_REGISTRATION_LIMIT = 30;

/**
 * Limits for the endpoints an attacker would brute-force. Use with
 * @UseGuards(AuthRateLimitGuard). Counters are in memory, per API instance.
 *
 * - Login is counted per IP *and* email: a campus library has many readers
 *   behind one IP, so a per-IP limit would lock everyone out, while this still
 *   caps password guessing against any single account.
 * - Registration is counted per IP: 30, unless REGISTRATION_LIMIT says otherwise (a sign-up day
 *   where many people share one address).
 * - Asking for a password link, and using one, are counted per IP. How many links one
 *   account can have at a time is limited as well, in PasswordService.
 * - Invitation acceptance is counted per IP and signed-in user, to slow token guessing.
 */
export const LoginRateLimit = () => Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES_MS } });
export const RegisterRateLimit = () => 
  Throttle({ default: { limit: () => Number(process.env.REGISTRATION_LIMIT) || DEFAULT_REGISTRATION_LIMIT, ttl: FIFTEEN_MINUTES_MS } });
export const PasswordResetRateLimit = () => Throttle({ default: { limit: 20, ttl: FIFTEEN_MINUTES_MS } });
/** What a signed-in user confirms with their password. */
export const SensitiveRateLimit = () => Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES_MS } });
export const InviteAcceptRateLimit = () => Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES_MS } });

@Injectable()
export class AuthRateLimitGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const path: string = req.route?.path || req.path || '';

    if (path.endsWith('/auth/login')) {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `${ip}|${email}`;
    }
    if (req.user?.userId) {
      return `${ip}|${req.user.userId}`;
    }
    return ip;
  }
}
