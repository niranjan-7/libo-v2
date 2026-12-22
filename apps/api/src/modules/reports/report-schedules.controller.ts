import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards,
} from '@nestjs/common';
import { ReportFrequency, ReportKind, ReportScheduleDto, ReportSchedulesResponse } from '@library/contracts';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsUUID } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { ReportSchedulesService } from './report-schedules.service';
import { REPORT_KINDS } from './reports.service';

export class CreateReportScheduleDto {
  @IsIn(REPORT_KINDS)
  kind!: ReportKind;

  @IsIn(['DAILY', 'WEEKLY', 'MONTHLY'])
  frequency!: ReportFrequency;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one person to send it to.' })
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  recipientUserIds!: string[];
}

export class UpdateReportScheduleDto {
  @IsBoolean()
  active!: boolean;
}

@Controller('organizations/:orgId/libraries/:libraryId/report-schedules')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff()
export class ReportSchedulesController {
  constructor(private readonly schedules: ReportSchedulesService) {}

  @Get()
  list(@Param('orgId') orgId: string, @Param('libraryId') libraryId: string): Promise<ReportSchedulesResponse> {
    return this.schedules.list(orgId, libraryId);
  }

  @Post()
  create(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportScheduleDto,
  ): Promise<ReportScheduleDto> {
    return this.schedules.create(orgId, libraryId, user.userId, dto);
  }

  @Put(':scheduleId')
  update(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateReportScheduleDto,
  ): Promise<ReportScheduleDto> {
    return this.schedules.setActive(orgId, libraryId, user.userId, scheduleId, dto.active);
  }

  @Delete(':scheduleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.schedules.remove(orgId, libraryId, user.userId, scheduleId);
  }

  @Post(':scheduleId/send')
  @HttpCode(HttpStatus.OK)
  send(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ sentTo: number }> {
    return this.schedules.sendNow(orgId, libraryId, user.userId, scheduleId);
  }
}
