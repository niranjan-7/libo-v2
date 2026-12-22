import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ReadingYearDto, WishlistItemDto, YearReviewDto } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ReadingYearQueryDto, UpdateReadingGoalDto, UpdateReadingPreferencesDto } from './reading.dto';
import { ReadingService } from './reading.service';
import { WishlistService } from './wishlist.service';
import { YearReviewService } from './year-review.service';

/** The signed-in reader's want-to-read list. There is deliberately no way to see anyone else's. */
@Controller('organizations/:orgId/libraries/:libraryId/wishlist')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  list(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WishlistItemDto[]> {
    return this.wishlist.list(orgId, libraryId, user.userId);
  }

  @Put(':bookId')
  @HttpCode(HttpStatus.NO_CONTENT)
  add(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.wishlist.add(orgId, libraryId, user.userId, bookId);
  }

  @Delete(':bookId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.wishlist.remove(orgId, libraryId, user.userId, bookId);
  }
}

/** The signed-in reader's reading history and goal. Private to them, staff included. */
@Controller('organizations/:orgId/libraries/:libraryId/reading')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class ReadingController {
  constructor(
    private readonly reading: ReadingService,
    private readonly yearReview: YearReviewService,
  ) {}

  @Get()
  getYear(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReadingYearQueryDto,
  ): Promise<ReadingYearDto> {
    return this.reading.getYear(orgId, libraryId, user.userId, query.year);
  }

  @Get('review')
  review(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ReadingYearQueryDto,
  ): Promise<YearReviewDto> {
    return this.yearReview.get(orgId, libraryId, user.userId, query.year);
  }

  @Get('history.csv')
  async download(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { csv, today } = await this.reading.historyCsv(orgId, libraryId, user.userId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="my-reading-${today}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Put('goal')
  setGoal(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateReadingGoalDto,
  ): Promise<ReadingYearDto> {
    return this.reading.setGoal(orgId, libraryId, user.userId, dto.target);
  }

  @Put('preferences')
  setPreferences(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateReadingPreferencesDto,
  ): Promise<ReadingYearDto> {
    return this.reading.setKeepHistory(orgId, libraryId, user.userId, dto.keepHistory);
  }

  @Delete('history')
  clear(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ReadingYearDto> {
    return this.reading.clearHistory(orgId, libraryId, user.userId);
  }
}
