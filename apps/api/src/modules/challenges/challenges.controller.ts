import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { SaveChallengeDto, ShowNameDto } from './challenges.dto';
import { ChallengesService } from './challenges.service';

@Controller('organizations/:orgId/libraries/:libraryId/challenges')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class ChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.challenges.list(org, lib, user.userId);
  }

  @Post()
  @RequireLibraryStaff()
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveChallengeDto) {
    return this.challenges.create(org, lib, user.userId, dto);
  }

  @Put(':id')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveChallengeDto,
  ) {
    return this.challenges.update(org, lib, user.userId, id, dto);
  }

  @Delete(':id')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.challenges.remove(org, lib, user.userId, id);
  }

  /** Whether the caller's name is on the leaderboard */
  @Put(':id/my-name')
  @HttpCode(HttpStatus.NO_CONTENT)
  showMyName(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ShowNameDto,
  ) {
    return this.challenges.showMyName(org, lib, user.userId, id, dto.showName);
  }
}
