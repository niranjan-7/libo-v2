import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards,
} from '@nestjs/common';
import { SavedSearchDto, SavedSearchesResponse } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { CreateSavedSearchDto, UpdateSavedSearchDto } from './reading.dto';
import { SavedSearchesService } from './saved-searches.service';

/** The signed-in reader's own saved searches; nobody can see anyone else's. */
@Controller('organizations/:orgId/libraries/:libraryId/saved-searches')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class SavedSearchesController {
  constructor(private readonly searches: SavedSearchesService) {}

  @Get()
  list(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SavedSearchesResponse> {
    return this.searches.list(orgId, libraryId, user.userId);
  }

  @Post()
  create(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSavedSearchDto,
  ): Promise<SavedSearchDto> {
    return this.searches.create(orgId, libraryId, user.userId, dto);
  }

  @Put(':searchId')
  update(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('searchId', ParseUUIDPipe) searchId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateSavedSearchDto,
  ): Promise<SavedSearchDto> {
    return this.searches.setAlerts(orgId, libraryId, user.userId, searchId, dto.alertsOn);
  }

  @Delete(':searchId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('searchId', ParseUUIDPipe) searchId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.searches.remove(orgId, libraryId, user.userId, searchId);
  }
}
