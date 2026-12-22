import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { SaveNoticeDto } from './notices.dto';
import { NoticesService } from './notices.service';

const editor = (user: AuthenticatedUser, access: LibraryAccess) => ({ userId: user.userId, isAdmin: access.role === 'ADMIN' });

@Controller('organizations/:orgId/libraries/:libraryId/notices')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class NoticesController {
  constructor(private readonly notices: NoticesService) {}

  /** Today's notices, for any member */
  @Get()
  current(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.notices.current(org, lib);
  }

  /** Coming, current and recent ones, for staff */
  @Get('all')
  @RequireLibraryStaff()
  all(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.notices.all(org, lib);
  }

  @Post()
  @RequireLibraryStaff()
  create(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
    @Body() dto: SaveNoticeDto,
  ) {
    return this.notices.create(org, lib, editor(user, access), dto);
  }

  @Put(':id')
  @RequireLibraryStaff()
  update(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
    @Body() dto: SaveNoticeDto,
  ) {
    return this.notices.update(org, lib, editor(user, access), id, dto);
  }

  @Delete(':id')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    return this.notices.remove(org, lib, editor(user, access), id);
  }
}
