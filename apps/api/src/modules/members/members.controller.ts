import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { AuthRateLimitGuard, RegisterRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { FirstSignInDto, FirstSignInTokenDto, MemberImportDto } from './members.dto';
import { MembersService } from './members.service';

/** Library staff add members, and give them their link. */
@Controller('organizations/:orgId/libraries/:libraryId/members')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('MEMBERS')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Post('import')
  @HttpCode(HttpStatus.OK)
  import(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MemberImportDto,
  ) {
    return this.members.import(org, lib, user.userId, dto);
  }

  /** Added by staff, and not signed in yet */
  @Get('waiting')
  waiting(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.members.waiting(org, lib);
  }

  @Post(':userId/first-link')
  @HttpCode(HttpStatus.OK)
  renewLink(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.members.renewLink(org, lib, userId);
  }
}

/** For the person themselves, who has no account to sign in with yet: the link is the proof. */
@Controller('first-sign-in')
@UseGuards(AuthRateLimitGuard)
@RegisterRateLimit()
export class FirstSignInController {
  constructor(private readonly members: MembersService) {}

  @Post('check')
  @HttpCode(HttpStatus.OK)
  check(@Body() dto: FirstSignInTokenDto) {
    return this.members.firstSignInInfo(dto.token);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  choosePassword(@Body() dto: FirstSignInDto) {
    return this.members.firstSignIn(dto.token, dto.password);
  }
}
