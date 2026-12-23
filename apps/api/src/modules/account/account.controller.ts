import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { Response } from 'express';
import { AccountDeletionDto, UserPreferences } from '@library/contracts';
import { AUTH_COOKIE_NAME, sessionCookie } from '../../common/auth/session-token';
import { AllowWithoutTwoFactor } from '../../common/decorators/allow-without-two-factor.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthRateLimitGuard, SensitiveRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthService } from '../auth/auth.service';
import { ConfirmIdentityDto } from '../auth/dto/auth.dto';
import { TwoFactorService } from '../auth/two-factor.service';
import { AccountService } from './account.service';
import { SavePreferencesDto } from './preferences.dto';

class ExportQueryDto {
  @IsOptional()
  @IsIn(['json', 'csv'])
  format: 'json' | 'csv' = 'json';
}

/** What anyone can do with their own data. */
@Controller('account')
@UseGuards(JwtAuthGuard, AuthRateLimitGuard)
@AllowWithoutTwoFactor()
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  @Get('export')
  @SensitiveRateLimit()
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Query() { format }: ExportQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const data = await this.account.export(user.userId);
    response.setHeader('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="my-library-data-${data.exportedAt.slice(0, 10)}.${format}"`);
    response.setHeader('Cache-Control', 'no-store');
    return format === 'csv' ? this.account.toCsv(data) : JSON.stringify(data, null, 2);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: AuthenticatedUser): Promise<UserPreferences> {
    return this.account.preferences(user.userId);
  }

  @Put('preferences')
  savePreferences(@CurrentUser() user: AuthenticatedUser, @Body() dto: SavePreferencesDto): Promise<UserPreferences> {
    return this.account.savePreferences(user.userId, dto);
  }

  /** What stands in the way of deleting the account, and what would be lost. */
  @Get('deletion')
  deletion(@CurrentUser() user: AuthenticatedUser): Promise<AccountDeletionDto> {
    return this.account.deletionCheck(user.userId);
  }

  @Post('delete')
  @SensitiveRateLimit()
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmIdentityDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.confirmPassword(user.userId, dto.password);
    if (await this.auth.hasTwoFactor(user.userId)) await this.twoFactor.verify(user.userId, dto.code ?? '');
    await this.account.delete(user.userId);
    response.clearCookie(AUTH_COOKIE_NAME, sessionCookie());
  }
}
