import { BadRequestException, Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { ReportKind, TrendsDto } from '@library/contracts';
import { REPORT_KINDS as KINDS, ReportsService } from './reports.service';
import { TrendsService } from './trends.service';

/**
 * Spreadsheet (CSV) downloads for library staff: loan history, fines, copy inventory, members, weeding and replacements.
 * GET .../reports/loans.csv?from=2026-01-01&to=2026-12-31 (dates optional, inclusive).
 */
@Controller('organizations/:orgId/libraries/:libraryId/reports')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get(':file')
  @RequireLibraryStaff('REPORTS')
  async download(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<string> {
    const kind = file.replace(/\.csv$/, '') as ReportKind;
    if (!KINDS.includes(kind)) {
      throw new BadRequestException(`Unknown report "${file}". Choose one of: ${KINDS.map((k) => `${k}.csv`).join(', ')}`);
    }
    const { csv, today } = await this.reportsService.buildFile(orgId, libraryId, kind, {
      from: from || undefined,
      to: to || undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}-${today}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }
}

@Controller('organizations/:orgId/libraries/:libraryId/trends')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class TrendsController {
  constructor(private readonly trends: TrendsService) {}

  @Get()
  @RequireLibraryStaff('REPORTS')
  get(@Param('orgId') orgId: string, @Param('libraryId') libraryId: string): Promise<TrendsDto> {
    return this.trends.get(orgId, libraryId);
  }
}
