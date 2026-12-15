import {
  Injectable,
  CanActivate,
  ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extractSessionToken, verifySessionToken } from '../auth/session-token';

/**
 * Attaches the user when a valid token is present, otherwise continues as a guest.
 * Only used on read-only routes, so no CSRF check is needed here.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const extracted = extractSessionToken(request);
    request.user = null;

    if (extracted) {
      try {
        request.user = verifySessionToken(extracted.token, this.configService.getOrThrow<string>('JWT_SECRET'));
      } catch {
        request.user = null;
      }
    }

    return true;
  }
}
