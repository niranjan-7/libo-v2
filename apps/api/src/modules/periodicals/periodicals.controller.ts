import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { CheckInIssueDto, SavePeriodicalDto } from './periodicals.dto';
import { PeriodicalsService } from './periodicals.service';

const Id = () => Param('id', new ParseUUIDPipe());

/** For staff. Readers find magazines and newspapers in the catalog. */
@Controller('organizations/:orgId/libraries/:libraryId/periodicals')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('CATALOG')
export class PeriodicalsController {
  constructor(private readonly periodicals: PeriodicalsService) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.periodicals.list(org, lib);
  }

  @Post()
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SavePeriodicalDto) {
    return this.periodicals.create(org, lib, user.userId, dto);
  }

  @Put(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SavePeriodicalDto) {
    return this.periodicals.update(org, lib, user.userId, id, dto);
  }

  @Post(':id/end')
  @HttpCode(HttpStatus.NO_CONTENT)
  end(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.periodicals.end(org, lib, user.userId, id);
  }

  @Post(':id/issues')
  checkIn(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CheckInIssueDto) {
    return this.periodicals.checkIn(org, lib, user.userId, id, dto);
  }

  @Post(':id/missing')
  @HttpCode(HttpStatus.NO_CONTENT)
  markMissing(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.periodicals.markMissing(org, lib, user.userId, id);
  }
}
