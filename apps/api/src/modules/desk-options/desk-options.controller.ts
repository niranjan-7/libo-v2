import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsString, MaxLength } from 'class-validator';
import { DeskOptionsDto, OrgRole, ReceiptPaper, ReceiptPrinting } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const SETTING = 'desk_options';
const DEFAULTS: DeskOptionsDto = { receipts: 'NEVER', paper: 'THERMAL_80', showLogo: true, footer: '', tour: true };

export class SaveDeskOptionsDto implements DeskOptionsDto {
  @IsIn(['AUTO', 'ASK', 'NEVER'])
  receipts!: ReceiptPrinting;

  @IsIn(['A4', 'THERMAL_80'])
  paper!: ReceiptPaper;

  @IsBoolean()
  showLogo!: boolean;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(300)
  footer!: string;

  @IsBoolean()
  tour!: boolean;
}

/** Receipts at this library, and whether new people are shown around. */
@Controller('organizations/:orgId/libraries/:libraryId/desk-options')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class DeskOptionsController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async get(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<DeskOptionsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const [row] = await db.query(`SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = $2`, [lib, SETTING]);
    return { ...DEFAULTS, ...row?.value };
  }

  @Put()
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async save(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveDeskOptionsDto,
  ): Promise<DeskOptionsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const value = { ...dto };
    await db.query(
      `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at") VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT ("library_id", "setting_key") DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
      [lib, SETTING, JSON.stringify(value), user.userId],
    );
    await this.auditService.log(org, { libraryId: lib, actorUserId: user.userId, action: 'DESK_OPTIONS_CHANGED', entityType: 'LIBRARY', entityId: lib, newValue: value });
    return this.get(org, lib);
  }
}
