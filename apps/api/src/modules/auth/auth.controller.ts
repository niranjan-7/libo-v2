import {
  Controller,
  Post,
  Get,
  Body,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { AuthResponse } from '@library/contracts';
import { AuthService } from './auth.service';
import { AUTH_COOKIE_NAME, sessionCookie } from '../../common/auth/session-token';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import { AuthRateLimitGuard, LoginRateLimit, RegisterRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @UseGuards(AuthRateLimitGuard)
  @RegisterRateLimit()
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const authResult = await this.authService.register(dto);
    this.setAuthCookie(response, authResult.token);
    return authResult;
  }

  @Post('login')
  @UseGuards(AuthRateLimitGuard)
  @LoginRateLimit()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const authResult = await this.authService.login(dto);
    this.setAuthCookie(response, authResult.token);
    return authResult;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(AUTH_COOKIE_NAME, sessionCookie());
    return { success: true, message: 'Logged out successfully' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<AuthResponse> {
    return this.authService.getMe(user.userId);
  }

  private setAuthCookie(response: Response, token: string) {
    response.cookie(AUTH_COOKIE_NAME, token, sessionCookie(7));
  }
}
