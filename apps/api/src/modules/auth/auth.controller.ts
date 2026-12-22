import {
  Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { AuthResponse, ForgotPasswordResponse, LoginResponse, RecoveryCodesDto, SecurityDto, SessionDto, TwoFactorSetupDto } from '@library/contracts';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { TwoFactorService } from './two-factor.service';
import { AUTH_COOKIE_NAME, extractSessionToken, sessionCookie, verifySessionToken } from '../../common/auth/session-token';
import { closeOtherSessions, closeSession, SESSION_DAYS } from '../../common/auth/sessions';
import {
  ChangePasswordDto, CodeDto, ForgotPasswordDto, LoginCodeDto, LoginDto, PasswordAndCodeDto, PasswordDto, RegisterDto, ResetPasswordDto,
} from './dto/auth.dto';
import {
  AuthRateLimitGuard, LoginRateLimit, PasswordResetRateLimit, RegisterRateLimit, SensitiveRateLimit,
} from '../../common/guards/auth-rate-limit.guard';
import { AllowWithoutTwoFactor } from '../../common/decorators/allow-without-two-factor.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Controller('auth')
@AllowWithoutTwoFactor()
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly passwords: PasswordService,
    private readonly twoFactor: TwoFactorService,
    private readonly controlPlane: DataSource,
    private readonly config: ConfigService,
  ) {}

  @Post('register')
  @UseGuards(AuthRateLimitGuard)
  @RegisterRateLimit()
  async register(
    @Body() dto: RegisterDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const authResult = await this.authService.register(dto, userAgent);
    this.setAuthCookie(response, authResult.token);
    return authResult;
  }

  /** With two-step sign-in on, answers with a challenge instead of a session; `login/code` finishes it. */
  @Post('login')
  @UseGuards(AuthRateLimitGuard)
  @LoginRateLimit()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const result = await this.authService.login(dto, userAgent);
    if ('token' in result) this.setAuthCookie(response, result.token);
    return result;
  }

  @Post('login/code')
  @HttpCode(HttpStatus.OK)
  async loginCode(
    @Body() dto: LoginCodeDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const userId = this.authService.readChallenge(dto.challenge);
    await this.twoFactor.verify(userId, dto.code);
    const result = await this.authService.signIn(userId, userAgent);
    this.setAuthCookie(response, result.token);
    return result;
  }

  /**
   * Answers the same, and just as fast, whether or not the address has an account: the work is done
   * afterwards. What did or didn't happen is only in the server log.
   */
  @Post('password/forgot')
  @UseGuards(AuthRateLimitGuard)
  @PasswordResetRateLimit()
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto): ForgotPasswordResponse {
    if (!this.passwords.canEmail) return { emailAvailable: false };
    this.passwords.sendLink(dto.email).catch((err) => this.logger.error(`A password link couldn't be made: ${err.message}`));
    return { emailAvailable: true };
  }

  @Post('password/reset')
  @UseGuards(AuthRateLimitGuard)
  @PasswordResetRateLimit()
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.passwords.reset(dto.token, dto.password);
  }

  @Post('password/change')
  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @SensitiveRateLimit()
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePasswordDto): Promise<void> {
    await this.authService.confirmPassword(user.userId, dto.password);
    if (await this.authService.hasTwoFactor(user.userId)) await this.twoFactor.verify(user.userId, dto.code ?? '');
    await this.passwords.change(user, dto.newPassword);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const extracted = extractSessionToken(request);
    if (extracted) {
      try {
        const { sessionId, userId } = verifySessionToken(extracted.token, this.config.getOrThrow<string>('JWT_SECRET'));
        await closeSession(this.controlPlane, sessionId, userId);
      } catch {
        // Expired or not a session: clearing the cookie is all there is to do.
      }
    }
    response.clearCookie(AUTH_COOKIE_NAME, sessionCookie());
    return { success: true, message: 'Logged out successfully' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<AuthResponse> {
    return this.authService.getMe(user.userId, user.sessionId);
  }

  @Get('security')
  @UseGuards(JwtAuthGuard)
  async security(@CurrentUser() user: AuthenticatedUser): Promise<SecurityDto> {
    const [{ enabled, recoveryCodesLeft }, required, rows] = await Promise.all([
      this.twoFactor.status(user.userId),
      this.authService.needsTwoFactor(user.userId),
      this.controlPlane.query(
        `SELECT "session_id" AS "sessionId", "device", "created_at" AS "signedInAt", "last_seen_at" AS "lastSeenAt"
         FROM "user_sessions" WHERE "user_id" = $1 AND "expires_at" > NOW() ORDER BY "last_seen_at" DESC`,
        [user.userId],
      ),
    ]);
    const sessions: SessionDto[] = rows
      .map((s: any) => ({ ...s, current: s.sessionId === user.sessionId }))
      .sort((a: SessionDto, b: SessionDto) => Number(b.current) - Number(a.current));
    return { twoFactorEnabled: enabled, twoFactorRequired: required, recoveryCodesLeft, sessions };
  }

  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async endSession(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    if (!(await closeSession(this.controlPlane, id, user.userId))) throw new NotFoundException('That device is already signed out.');
  }

  @Post('sessions/end-others')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async endOtherSessions(@CurrentUser() user: AuthenticatedUser): Promise<{ signedOut: number }> {
    return { signedOut: await closeOtherSessions(this.controlPlane, user.sessionId, user.userId) };
  }

  @Post('two-factor/setup')
  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @SensitiveRateLimit()
  @HttpCode(HttpStatus.OK)
  async setUpTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: PasswordDto): Promise<TwoFactorSetupDto> {
    await this.authService.confirmPassword(user.userId, dto.password);
    return this.twoFactor.setup(user);
  }

  @Post('two-factor/enable')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async enableTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: CodeDto): Promise<RecoveryCodesDto> {
    return { recoveryCodes: await this.twoFactor.enable(user, dto.code) };
  }

  @Post('two-factor/recovery-codes')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async renewRecoveryCodes(@CurrentUser() user: AuthenticatedUser, @Body() dto: CodeDto): Promise<RecoveryCodesDto> {
    return { recoveryCodes: await this.twoFactor.renewRecoveryCodes(user.userId, dto.code) };
  }

  @Post('two-factor/disable')
  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @SensitiveRateLimit()
  @HttpCode(HttpStatus.NO_CONTENT)
  async disableTwoFactor(@CurrentUser() user: AuthenticatedUser, @Body() dto: PasswordAndCodeDto): Promise<void> {
    await this.authService.confirmPassword(user.userId, dto.password);
    await this.twoFactor.disable(user.userId, dto.code);
  }

  private setAuthCookie(response: Response, token: string) {
    response.cookie(AUTH_COOKIE_NAME, token, sessionCookie(SESSION_DAYS));
  }
}
