import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { QuickFindResponse } from '@library/contracts';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { QuickFindService } from './quick-find.service';

export class QuickFindQueryDto {
  @IsString()
  @MaxLength(200)
  q!: string;
}

@Controller('organizations/:orgId/libraries/:libraryId/quick-find')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class QuickFindController {
  constructor(private readonly quickFind: QuickFindService) {}

  /** Up to 5 members, books and copies matching what was typed or scanned. */
  @Get()
  @RequireLibraryStaff()
  find(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() query: QuickFindQueryDto,
  ): Promise<QuickFindResponse> {
    return this.quickFind.find(orgId, libraryId, query.q);
  }
}
