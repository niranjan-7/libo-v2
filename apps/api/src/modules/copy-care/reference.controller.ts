import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import { OrgRole, ReferenceRules, ReferenceSuggestionsDto } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { REFERENCE_RULES_KEY, referenceSuggestions } from './reference-copies';

const DISMISS_MONTHS = 6;

export class ReferenceRulesDto implements ReferenceRules {
  @IsInt() @Min(0) @Max(1000)
  shortPages!: number;

  @IsInt() @Min(0) @Max(60)
  quickDays!: number;

  @IsInt() @Min(1) @Max(50)
  wornTimes!: number;

  @IsInt() @Min(1) @Max(100)
  queueLength!: number;

  @IsInt() @Min(10) @Max(140)
  minScore!: number;
}

/** Which copies to keep in the library. Accepting a suggestion is an ordinary change to the copy. */
@Controller('organizations/:orgId/libraries/:libraryId/reference-suggestions')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('CATALOG')
export class ReferenceController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async list(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<ReferenceSuggestionsDto> {
    return referenceSuggestions(await this.tenantConnectionService.getTenantConnection(org), lib);
  }

  @Put('rules')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async saveRules(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReferenceRulesDto,
  ): Promise<ReferenceSuggestionsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    await db.query(
      `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at") VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT ("library_id", "setting_key") DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
      [lib, REFERENCE_RULES_KEY, JSON.stringify(dto), user.userId],
    );
    await this.auditService.log(org, {
      libraryId: lib, actorUserId: user.userId, action: 'REFERENCE_RULES_CHANGED', entityType: 'LIBRARY', entityId: lib, newValue: { ...dto },
    });
    return referenceSuggestions(db, lib);
  }

  @Post(':copyId/dismiss')
  @HttpCode(HttpStatus.NO_CONTENT)
  async dismiss(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('copyId', new ParseUUIDPipe()) copyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const saved = await db.query(
      `INSERT INTO "reference_dismissals" ("copy_id", "until", "dismissed_by_user_id")
       SELECT "copy_id", NOW() + INTERVAL '${DISMISS_MONTHS} months', $3 FROM "book_copies" WHERE "copy_id" = $1 AND "library_id" = $2
       ON CONFLICT ("copy_id") DO UPDATE SET "until" = EXCLUDED."until", "dismissed_by_user_id" = EXCLUDED."dismissed_by_user_id" RETURNING 1`,
      [copyId, lib, user.userId],
    );
    if (saved.length === 0) throw new NotFoundException('That copy is not in this library.');
  }
}
