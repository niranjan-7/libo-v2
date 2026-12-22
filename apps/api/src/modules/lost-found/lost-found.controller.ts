import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ClaimDto, ReturnFoundItemDto, SaveFoundItemDto } from './lost-found.dto';
import { LostFoundService } from './lost-found.service';

const uuid = () => new ParseUUIDPipe();

@Controller('organizations/:orgId/libraries/:libraryId/found-items')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class LostFoundController {
  constructor(private readonly items: LostFoundService) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.items.list(org, lib, user.userId);
  }

  @Get('all')
  @RequireLibraryStaff()
  listForStaff(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.items.listForStaff(org, lib);
  }

  @Post()
  @RequireLibraryStaff()
  add(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveFoundItemDto) {
    return this.items.save(org, lib, user.userId, null, dto);
  }

  @Put(':itemId')
  @RequireLibraryStaff()
  edit(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveFoundItemDto,
  ) {
    return this.items.save(org, lib, user.userId, itemId, dto);
  }

  /** A reader says it is theirs */
  @Post(':itemId/claim')
  @HttpCode(HttpStatus.NO_CONTENT)
  claim(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClaimDto,
  ) {
    return this.items.claim(org, lib, user.userId, itemId, dto.message);
  }

  @Delete(':itemId/claim')
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.items.withdraw(org, lib, user.userId, itemId);
  }

  @Post(':itemId/claims/:userId/decline')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @Param('userId', uuid()) claimantId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.items.decline(org, lib, user.userId, itemId, claimantId);
  }

  @Post(':itemId/return')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  markReturned(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReturnFoundItemDto,
  ) {
    return this.items.markReturned(org, lib, user.userId, itemId, dto.claimantUserId);
  }

  @Post(':itemId/dispose')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  dispose(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('itemId', uuid()) itemId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.items.dispose(org, lib, user.userId, itemId);
  }
}
