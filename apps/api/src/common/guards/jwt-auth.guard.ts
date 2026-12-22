import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { isStaffTwoFactorRequired } from '../../config/env.validation';
import { assertCsrfSafe, extractSessionToken, SessionClaims, verifySessionToken } from '../auth/session-token';
import { findSession } from '../auth/sessions';
import { ALLOW_WITHOUT_TWO_FACTOR } from '../decorators/allow-without-two-factor.decorator';

/** Lets in a signed-in user whose session hasn't been signed out, and owners and admins only with two-step sign-in. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly controlPlane: DataSource,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const extracted = extractSessionToken(request);

    if (!extracted) {
      throw new UnauthorizedException('Authentication required');
    }

    let claims: SessionClaims;
    try {
      claims = verifySessionToken(extracted.token, this.configService.getOrThrow<string>('JWT_SECRET'));
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }
    assertCsrfSafe(request, extracted);

    // Outside the try: a database problem is not a sign-out.
    const session = await findSession(this.controlPlane, claims.sessionId, claims.userId);
    if (!session) throw new UnauthorizedException('You have been signed out. Please sign in again.');
    if (
      session.managesOrganization &&
      !session.twoFactorOn &&
      isStaffTwoFactorRequired(this.configService) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_TWO_FACTOR, [context.getHandler(), context.getClass()])
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Set up two-step sign-in to carry on. Owners and admins need it.',
      });
    }

    request.user = { userId: claims.userId, email: session.email, sessionId: claims.sessionId };
    return true;
  }
}
