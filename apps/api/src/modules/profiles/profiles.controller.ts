import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ReadersQueryDto, SaveMyProfileDto } from './profiles.dto';
import { ProfilesService } from './profiles.service';

/** Fixed paths come before :userId, so they aren't read as one. */
@Controller('organizations/:orgId/libraries/:libraryId/profiles')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get()
  readers(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Query() query: ReadersQueryDto) {
    return this.profiles.readers(org, lib, user.userId, query.search);
  }

  @Get('me')
  mine(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.profiles.mine(org, lib, user.userId);
  }

  @Put('me')
  saveMine(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveMyProfileDto) {
    return this.profiles.saveMine(org, lib, user.userId, dto);
  }

  @Get('feed')
  feed(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.profiles.feed(org, lib, user.userId);
  }

  @Get(':userId')
  profile(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.profiles.profile(org, lib, user.userId, userId);
  }

  @Post(':userId/follow')
  @HttpCode(HttpStatus.NO_CONTENT)
  follow(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.profiles.follow(org, lib, user.userId, userId);
  }

  @Delete(':userId/follow')
  @HttpCode(HttpStatus.NO_CONTENT)
  unfollow(@Param('orgId') org: string, @Param('userId', new ParseUUIDPipe()) userId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.profiles.unfollow(org, user.userId, userId);
  }
}
