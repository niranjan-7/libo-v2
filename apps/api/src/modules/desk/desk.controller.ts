import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { can } from '../../common/auth/permissions';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { DeskService } from './desk.service';

export class TimelineQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class ReaderNoteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body!: string;
}

@Controller('organizations/:orgId/libraries/:libraryId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('MEMBERS')
export class DeskController {
  constructor(private readonly desk: DeskService) {}

  @Get('desk/today')
  @RequireLibraryStaff('CHECK_IN', 'CHECKOUT')
  async today(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentLibraryAccess() access: LibraryAccess) {
    const today = await this.desk.today(org, lib);
    return can(access, 'MEMBERS') ? today : { ...today, newMembers: { count: 0, items: [] } };
  }

  @Get('readers/:userId/timeline')
  timeline(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', new ParseUUIDPipe()) readerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
    @Query() query: TimelineQueryDto,
  ) {
    return this.desk.timeline(org, lib, readerId, { userId: user.userId, isAdmin: access.role === 'ADMIN' }, query.offset ?? 0);
  }

  @Post('readers/:userId/notes')
  addNote(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', new ParseUUIDPipe()) readerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReaderNoteDto,
  ) {
    return this.desk.addNote(org, lib, readerId, user.userId, dto.body);
  }

  @Delete('reader-notes/:noteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteNote(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('noteId', new ParseUUIDPipe()) noteId: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    return this.desk.deleteNote(org, lib, noteId, { userId: user.userId, isAdmin: access.role === 'ADMIN' });
  }
}
