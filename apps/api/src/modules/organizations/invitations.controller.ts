import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { AcceptInviteDto } from './dto/organization.dto';
import { AuthRateLimitGuard, InviteAcceptRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Controller('invitations')
@UseGuards(JwtAuthGuard)
export class InvitationsController {
  constructor(private readonly orgService: OrganizationsService) {}

  @Post('accept')
  @UseGuards(AuthRateLimitGuard)
  @InviteAcceptRateLimit()
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptInviteDto,
  ) {
    return this.orgService.acceptInvitation(user.userId, dto.token);
  }
}
