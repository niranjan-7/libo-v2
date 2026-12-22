import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { BookNoteKind, SaveBookNoteRequest } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { BookNotesService } from './book-notes.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveBookNoteDto implements SaveBookNoteRequest {
  @IsIn(['QUOTE', 'NOTE'])
  kind!: BookNoteKind;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write something first.' })
  @MaxLength(5000)
  body!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(20)
  page!: string;
}

export class AddBookNoteDto extends SaveBookNoteDto {
  @IsUUID()
  bookId!: string;
}

export class BookNotesQueryDto {
  @IsOptional()
  @IsUUID()
  bookId?: string;
}

export class ExportNotesDto {
  @IsIn(['csv', 'txt'])
  format!: 'csv' | 'txt';
}

/** The caller's own quotes and notes. There is deliberately no way to see anyone else's. */
@Controller('organizations/:orgId/libraries/:libraryId/book-notes')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class BookNotesController {
  constructor(private readonly notes: BookNotesService) {}

  @Get()
  list(@Param('orgId') org: string, @CurrentUser() user: AuthenticatedUser, @Query() query: BookNotesQueryDto) {
    return this.notes.list(org, user.userId, query.bookId);
  }

  @Get('export')
  async export(
    @Param('orgId') org: string, @CurrentUser() user: AuthenticatedUser, @Query() { format }: ExportNotesDto, @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    res.setHeader('Content-Type', `text/${format === 'csv' ? 'csv' : 'plain'}; charset=utf-8`);
    res.setHeader('Content-Disposition', `attachment; filename="my-quotes-and-notes.${format}"`);
    res.setHeader('Cache-Control', 'no-store');
    return this.notes.export(org, user.userId, format);
  }

  @Post()
  add(@Param('orgId') org: string, @CurrentUser() user: AuthenticatedUser, @Body() { bookId, ...note }: AddBookNoteDto) {
    return this.notes.add(org, user.userId, bookId, note);
  }

  @Put(':noteId')
  update(@Param('orgId') org: string, @Param('noteId', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveBookNoteDto) {
    return this.notes.update(org, user.userId, id, dto);
  }

  @Delete(':noteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('orgId') org: string, @Param('noteId', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.notes.remove(org, user.userId, id);
  }
}
