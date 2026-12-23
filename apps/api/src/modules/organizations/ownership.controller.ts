import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { OrgRole, OwnershipOfferDto } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { AuthRateLimitGuard, SensitiveRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuthService } from '../auth/auth.service';
import { ConfirmIdentityDto } from '../auth/dto/auth.dto';
import { TwoFactorService } from '../auth/two-factor.service';
import { OwnershipService } from './ownership.service';

class OfferOwnershipDto extends ConfirmIdentityDto {
  @IsUUID()
  userId!: string;
}

@Controller()
@UseGuards(JwtAuthGuard)
export class OwnershipController {
  constructor(
    private readonly ownership: OwnershipService,
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  /** Offers the caller made or was made */
  @Get('ownership-offers')
  mine(@CurrentUser() user: AuthenticatedUser): Promise<OwnershipOfferDto[]> {
    return this.ownership.offersOf(user.userId);
  }

  @Post('organizations/:orgId/ownership-offer')
  @UseGuards(OrgRoleGuard, AuthRateLimitGuard)
  @RequireOrgRole(OrgRole.OWNER)
  @SensitiveRateLimit()
  async offer(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: OfferOwnershipDto,
  ): Promise<OwnershipOfferDto> {
    await this.auth.confirmPassword(user.userId, dto.password);
    if (await this.auth.hasTwoFactor(user.userId)) await this.twoFactor.verify(user.userId, dto.code ?? '');
    return this.ownership.offer(orgId, user.userId, dto.userId);
  }

  /** Taken back by the owner, or declined by the other person */
  @Delete('organizations/:orgId/ownership-offer')
  @UseGuards(OrgRoleGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(@Param('orgId', ParseUUIDPipe) orgId: string, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.ownership.withdraw(orgId, user.userId);
  }

  @Post('organizations/:orgId/ownership-offer/accept')
  @UseGuards(OrgRoleGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  accept(@Param('orgId', ParseUUIDPipe) orgId: string, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.ownership.accept(orgId, user.userId);
  }
}
