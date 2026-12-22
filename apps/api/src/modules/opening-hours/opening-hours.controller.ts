import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { OpeningHoursDto, OrgRole, UpdateOpeningHoursResponse } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { UpdateOpeningHoursDto } from './opening-hours.dto';
import { OpeningHoursService } from './opening-hours.service';

@Controller('organizations/:orgId/libraries/:libraryId/opening-hours')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class OpeningHoursController {
  constructor(private readonly openingHours: OpeningHoursService) {}

  /** Weekly hours, holidays and the next seven days, for every member. */
  @Get()
  get(@Param('orgId') orgId: string, @Param('libraryId') libraryId: string): Promise<OpeningHoursDto> {
    return this.openingHours.get(orgId, libraryId);
  }

  /** Replaces the hours and holidays, and moves due dates off closed days. */
  @Put()
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  update(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOpeningHoursDto,
  ): Promise<UpdateOpeningHoursResponse> {
    return this.openingHours.update(orgId, libraryId, user.userId, dto);
  }
}
