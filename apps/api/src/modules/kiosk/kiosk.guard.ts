import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { assertCsrfSafe, extractSessionToken, KioskClaims, verifyKioskToken } from '../../common/auth/session-token';
import { KioskService, KioskSession } from './kiosk.service';

/** Lets in only a device in kiosk mode, and only while the person who started it is still staff there. */
@Injectable()
export class KioskGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly kiosks: KioskService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const extracted = extractSessionToken(request);
    let claims: KioskClaims;
    try {
      claims = verifyKioskToken(extracted?.token ?? '', this.configService.getOrThrow<string>('JWT_SECRET'));
    } catch {
      throw new UnauthorizedException('This device is not in kiosk mode.');
    }
    assertCsrfSafe(request, extracted!);
    request.kiosk = await this.kiosks.open(claims);
    return true;
  }
}

export const CurrentKiosk = createParamDecorator(
  (_data: unknown, context: ExecutionContext): KioskSession => context.switchToHttp().getRequest().kiosk,
);
