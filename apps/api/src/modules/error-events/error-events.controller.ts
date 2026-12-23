import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ErrorEventDetailDto, ErrorEventsResponse, OrgRole } from '@library/contracts';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuthRateLimitGuard } from '../../common/guards/auth-rate-limit.guard';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmailService } from '../email/email.service';
import { ErrorEventsService } from './error-events.service';
import { ClientErrorReportDto } from './error-events.dto';

const MAX_REPORT_BYTES = 8 * 1024;

/** Crashes reported by the web app: any signed-in user, rate-limited per user and IP. */
@Controller('client-errors')
@UseGuards(JwtAuthGuard, AuthRateLimitGuard)
export class ClientErrorsController {
  constructor(private readonly errorEvents: ErrorEventsService) {}

  @Post()
  @Throttle({ default: { limit: 30, ttl: 5 * 60 * 1000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async report(
    @Body() report: ClientErrorReportDto,
    @Req() req: { headers: Record<string, string | undefined> },
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    if (Number(req.headers['content-length'] ?? 0) > MAX_REPORT_BYTES) {
      throw new PayloadTooLargeException('Error reports are limited to 8 KB');
    }
    await this.errorEvents.recordClientReport(user.userId, report);
  }
}

/** The admin page: an organization's grouped errors (owners and admins only). */
@Controller('organizations/:orgId/errors')
@UseGuards(JwtAuthGuard, OrgRoleGuard)
@RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
export class ErrorEventsController {
  constructor(
    private readonly errorEvents: ErrorEventsService,
    private readonly email: EmailService,
  ) {}

  @Get()
  async list(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query('status') status?: string,
  ): Promise<ErrorEventsResponse> {
    const which = status === 'resolved' || status === 'all' ? status : 'open';
    return { items: await this.errorEvents.list(orgId, which), emailConfigured: this.email.configured };
  }

  /** Throws on purpose, so staff can check that monitoring works end to end. */
  @Post('test')
  testError(): never {
    throw new Error('Test error from the admin page');
  }

  @Get(':errorId')
  async get(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('errorId', ParseUUIDPipe) errorId: string,
  ): Promise<ErrorEventDetailDto> {
    return this.errorEvents.get(orgId, errorId);
  }

  @Post(':errorId/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('errorId', ParseUUIDPipe) errorId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ErrorEventDetailDto> {
    return this.errorEvents.resolve(orgId, errorId, user.userId);
  }
}
