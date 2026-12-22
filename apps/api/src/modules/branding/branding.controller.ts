import { BadRequestException, Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { contrastWithWhite, LibraryBrandingDto, MAX_LOGO_LENGTH, MIN_CONTRAST, OrgRole } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { loadBranding } from './branding';

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LOGO_PREFIX = 'data:image/png;base64,';

export class SaveBrandingDto implements LibraryBrandingDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @ValidateIf((o) => o.displayName !== null)
  @IsString()
  @MaxLength(60)
  displayName!: string | null;

  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @ValidateIf((o) => o.accent !== null)
  @Matches(/^#[0-9a-f]{6}$/, { message: 'Choose a colour like #235640.' })
  accent!: string | null;

  @ValidateIf((o) => o.logo !== null)
  @IsString()
  @MaxLength(MAX_LOGO_LENGTH, { message: 'That logo is too large.' })
  @Matches(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, { message: 'The logo has to be a PNG picture.' })
  logo!: string | null;
}

@Controller('organizations/:orgId/libraries/:libraryId/branding')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class BrandingController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async get(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<LibraryBrandingDto> {
    return loadBranding(await this.tenantConnectionService.getTenantConnection(org), lib);
  }

  @Put()
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async save(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() { displayName, accent, logo }: SaveBrandingDto,
  ): Promise<LibraryBrandingDto> {
    if (accent && contrastWithWhite(accent) < MIN_CONTRAST) {
      throw new BadRequestException("White text can't be read on that colour. Choose a darker one.");
    }
    if (logo && !Buffer.from(logo.slice(LOGO_PREFIX.length), 'base64').subarray(0, 8).equals(PNG_START)) {
      throw new BadRequestException('The logo has to be a PNG picture.');
    }
    const db = await this.tenantConnectionService.getTenantConnection(org);
    return db.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at")
         VALUES ($1, 'branding', $2, $3, NOW())
         ON CONFLICT ("library_id", "setting_key")
         DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
        [lib, JSON.stringify({ displayName, accent, logo }), user.userId],
      );
      await this.auditService.log(
        org,
        {
          libraryId: lib, actorUserId: user.userId, action: 'BRANDING_CHANGED', entityType: 'LIBRARY', entityId: lib,
          newValue: { displayName, accent, logo: !!logo },
        },
        manager,
      );
      return loadBranding(manager, lib);
    });
  }
}
