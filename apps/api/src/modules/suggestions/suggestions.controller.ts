import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards,
} from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { can } from '../../common/auth/permissions';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { CreateSuggestionDto, DecideSuggestionDto, SuggestionsQueryDto } from './suggestions.dto';
import { SuggestionsService } from './suggestions.service';

/** Any member may suggest and vote; staff decide. */
@Controller('organizations/:orgId/libraries/:libraryId/suggestions')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class SuggestionsController {
  constructor(private readonly suggestions: SuggestionsService) {}

  @Get()
  list(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() { userId }: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
    @Query() query: SuggestionsQueryDto,
  ) {
    return this.suggestions.list(org, lib, { userId, isStaff: can(access, 'CATALOG') }, query.show ?? 'open');
  }

  @Post()
  create(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() { userId }: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
    @Body() dto: CreateSuggestionDto,
  ) {
    return this.suggestions.create(org, lib, { userId, isStaff: can(access, 'CATALOG') }, dto);
  }

  @Post(':id/vote')
  @HttpCode(HttpStatus.OK)
  vote(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() { userId }: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    return this.suggestions.vote(org, lib, { userId, isStaff: can(access, 'CATALOG') }, id);
  }

  @Delete(':id/vote')
  @HttpCode(HttpStatus.NO_CONTENT)
  unvote(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() { userId }: AuthenticatedUser,
  ) {
    return this.suggestions.unvote(org, lib, userId, id);
  }

  @Post(':id/decide')
  @RequireLibraryStaff('CATALOG')
  @HttpCode(HttpStatus.OK)
  decide(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() { userId }: AuthenticatedUser,
    @Body() dto: DecideSuggestionDto,
  ) {
    return this.suggestions.decide(org, lib, { userId, isStaff: true }, id, dto);
  }
}
