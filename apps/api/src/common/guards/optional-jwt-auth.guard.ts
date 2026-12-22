import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { extractSessionToken, SessionClaims, verifySessionToken } from '../auth/session-token';
import { findSession } from '../auth/sessions';

/**
 * Attaches the user when a valid token is present, otherwise continues as a guest.
 * Only used on read-only routes, so no CSRF check is needed here.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly controlPlane: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const extracted = extractSessionToken(request);
    request.user = null;
    if (!extracted) return true;

    let claims: SessionClaims;
    try {
      claims = verifySessionToken(extracted.token, this.configService.getOrThrow<string>('JWT_SECRET'));
    } catch {
      return true;
    }
    const session = await findSession(this.controlPlane, claims.sessionId, claims.userId);
    if (session) request.user = { userId: claims.userId, email: session.email, sessionId: claims.sessionId };
    return true;
  }
}
