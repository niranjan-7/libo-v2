import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { OrgRole } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { can } from '../../common/auth/permissions';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireAdminOr, RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { CreateFineEventDto, CreateWaiverRequestDto, DecideWaiverDto, UpdateFineRulesDto } from './dto/fine-rules.dto';
import { FineRulesService } from './fine-rules.service';
import { WaiverRequestsService } from './waiver-requests.service';

/** Changing rules and waiving fines is for owners and admins, like waiving at the desk. */
@Controller('organizations/:orgId/libraries/:libraryId/fines')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class FineRulesController {
  constructor(
    private readonly rules: FineRulesService,
    private readonly waivers: WaiverRequestsService,
  ) {}

  @Get('rules')
  @RequireLibraryStaff('FINES')
  getRules(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.rules.getRules(org, lib);
  }

  @Put('rules')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  updateRules(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateFineRulesDto,
  ) {
    return this.rules.updateRules(org, lib, user.userId, dto);
  }

  /** Readers may see these too: an event is for them. */
  @Get('events')
  listEvents(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.rules.listEvents(org, lib);
  }

  @Post('events')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  createEvent(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFineEventDto,
  ) {
    return this.rules.createEvent(org, lib, user.userId, dto);
  }

  @Post('events/:eventId/cancel')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  cancelEvent(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('eventId', new ParseUUIDPipe()) eventId: string,
  ) {
    return this.rules.cancelEvent(org, lib, user.userId, eventId);
  }

  /** Staff see everyone's requests; a reader sees their own. */
  @Get('waiver-requests')
  listWaiverRequests(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: any,
  ) {
    return this.waivers.list(org, lib, can(req.libraryAccess, 'FINES') ? undefined : user.userId);
  }

  @Post('waiver-requests')
  createWaiverRequest(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWaiverRequestDto,
  ) {
    return this.waivers.create(org, lib, user.userId, dto);
  }

  @Post('waiver-requests/:requestId/decide')
  @RequireAdminOr('FINES')
  @HttpCode(HttpStatus.OK)
  decideWaiverRequest(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
    @Body() dto: DecideWaiverDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    return this.waivers.decide(org, lib, user.userId, requestId, dto, access.role === 'ADMIN');
  }
}
