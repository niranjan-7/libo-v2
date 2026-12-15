import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { assertCsrfSafe, extractSessionToken, verifySessionToken } from '../auth/session-token';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const extracted = extractSessionToken(request);

    if (!extracted) {
      throw new UnauthorizedException('Authentication required');
    }

    try {
      request.user = verifySessionToken(extracted.token, this.configService.getOrThrow<string>('JWT_SECRET'));
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }

    assertCsrfSafe(request, extracted);
    return true;
  }
}
