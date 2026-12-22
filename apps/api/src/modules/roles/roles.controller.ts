import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsIn, IsNotEmpty, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { OrgRole, SaveRoleRequest, STAFF_PERMISSIONS, StaffPermission } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { RolesService } from './roles.service';

export class SaveRoleDto implements SaveRoleRequest {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one thing this role may do.' })
  @ArrayUnique()
  @IsIn(STAFF_PERMISSIONS, { each: true })
  permissions!: StaffPermission[];
}

export class AssignRoleDto {
  /** null takes the role away */
  @ValidateIf((o) => o.roleId !== null)
  @IsUUID()
  roleId!: string | null;
}

/** Only owners and admins: whoever can hand out permissions has all of them. */
@Controller('organizations/:orgId/libraries/:libraryId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('roles')
  list(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.roles.list(org, lib);
  }

  @Post('roles')
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveRoleDto) {
    return this.roles.save(org, lib, user.userId, null, dto);
  }

  @Put('roles/:roleId')
  update(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('roleId', new ParseUUIDPipe()) roleId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveRoleDto,
  ) {
    return this.roles.save(org, lib, user.userId, roleId, dto);
  }

  @Delete('roles/:roleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('roleId', new ParseUUIDPipe()) roleId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.roles.remove(org, lib, user.userId, roleId);
  }

  @Put('members/:userId/role')
  @HttpCode(HttpStatus.NO_CONTENT)
  assign(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AssignRoleDto,
  ) {
    return this.roles.assign(org, lib, user.userId, userId, dto.roleId);
  }
}
