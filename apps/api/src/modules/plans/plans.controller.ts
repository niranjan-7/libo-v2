import { Body, Controller, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { OrgRole } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AssignPlanDto, PlanOpenDto, SavePlanDto } from './plans.dto';
import { PlansService } from './plans.service';

const uuid = () => new ParseUUIDPipe();

@Controller('organizations/:orgId/libraries/:libraryId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get('plans')
  @RequireLibraryStaff('MEMBERS')
  list(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.plans.list(org, lib);
  }

  @Post('plans')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SavePlanDto) {
    return this.plans.save(org, lib, user.userId, null, dto);
  }

  @Put('plans/:planId')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  update(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('planId', uuid()) planId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SavePlanDto,
  ) {
    return this.plans.save(org, lib, user.userId, planId, dto);
  }

  @Post('plans/:planId/open')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  setOpen(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('planId', uuid()) planId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PlanOpenDto,
  ) {
    return this.plans.setOpen(org, lib, user.userId, planId, dto.open);
  }

  /** The signed-in member's own plan, and what else they could choose */
  @Get('my-plan')
  mine(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.plans.mine(org, lib, user.userId);
  }

  @Post('my-plan/:planId')
  @HttpCode(HttpStatus.OK)
  choose(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('planId', uuid()) planId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.plans.choose(org, lib, user.userId, planId);
  }

  @Put('members/:userId/plan')
  @RequireLibraryStaff('MEMBERS')
  async assign(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', uuid()) userId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AssignPlanDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    if (!access.isStaff && userId === user.userId) {
      throw new ForbiddenException("You can't set your own plan here. Choose one on your library card page.");
    }
    return { plan: await this.plans.assign(org, lib, user.userId, userId, dto.planId) };
  }
}
