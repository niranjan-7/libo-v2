import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req, Res, UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { KioskSessionDto } from '@library/contracts';
import { AUTH_COOKIE_NAME, extractSessionToken, KIOSK_DAYS, sessionCookie } from '../../common/auth/session-token';
import { closeSession } from '../../common/auth/sessions';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { KioskCardDto, KioskCheckoutRequestDto, KioskPinDto } from './kiosk.dto';
import { CurrentKiosk, KioskGuard } from './kiosk.guard';
import { KioskService, KioskSession } from './kiosk.service';

/** Turning kiosk mode on, and seeing or ending it from elsewhere, for library staff. */
@Controller('organizations/:orgId/libraries/:libraryId/kiosks')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff()
export class KioskAdminController {
  constructor(
    private readonly kiosks: KioskService,
    private readonly controlPlane: DataSource,
  ) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.kiosks.list(org, lib);
  }

  /** Signs the caller out on this device: the kiosk's session takes the place of theirs. */
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  async start(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() { pin }: KioskPinDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    response.cookie(AUTH_COOKIE_NAME, await this.kiosks.start(org, lib, user.userId, pin), sessionCookie(KIOSK_DAYS));
    if (extractSessionToken(request)?.source === 'cookie') await closeSession(this.controlPlane, user.sessionId, user.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  end(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.kiosks.end(org, lib, user.userId, id);
  }
}

/** Everything a device in kiosk mode can do. */
@Controller('kiosk')
@UseGuards(KioskGuard)
export class KioskController {
  constructor(private readonly kiosks: KioskService) {}

  @Get()
  session(@CurrentKiosk() { libraryName, timezone, branding }: KioskSession): KioskSessionDto {
    return { libraryName, timezone, branding };
  }

  @Post('card')
  @HttpCode(HttpStatus.OK)
  card(@CurrentKiosk() kiosk: KioskSession, @Body() { cardNumber }: KioskCardDto) {
    return this.kiosks.reader(kiosk, cardNumber);
  }

  @Post('checkout')
  checkout(@CurrentKiosk() kiosk: KioskSession, @Body() { cardNumber, barcode }: KioskCheckoutRequestDto) {
    return this.kiosks.checkout(kiosk, cardNumber, barcode);
  }

  @Post('exit')
  @HttpCode(HttpStatus.NO_CONTENT)
  async exit(
    @CurrentKiosk() kiosk: KioskSession,
    @Body() { pin }: KioskPinDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.kiosks.exit(kiosk, pin);
    response.clearCookie(AUTH_COOKIE_NAME, sessionCookie());
  }
}
