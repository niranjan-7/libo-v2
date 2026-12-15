import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrgRole } from '@library/contracts';
import { TenantConnectionService } from '../../modules/tenant-connection/tenant-connection.service';
import { REQUIRE_LIBRARY_STAFF_KEY } from '../decorators/require-library-staff.decorator';
import { LibraryAccess } from '../decorators/library-access.decorator';

/**
 * Verifies that the caller may act inside the `:libraryId` from the route.
 *
 * Must run after OrgRoleGuard (it reads `request.orgMembership`).
 *
 * - Org OWNER/ADMIN: access to every library in their organization, as staff.
 * - Everyone else: needs an ACTIVE row in the tenant's `library_memberships`
 *   for this exact library. LIBRARIAN counts as staff, READER does not.
 *
 * Routes marked with @RequireLibraryStaff() additionally reject non-staff.
 * The resolved access is stored on `request.libraryAccess`.
 */
@Injectable()
export class LibraryAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantConnectionService: TenantConnectionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const libraryId: string | undefined = request.params?.libraryId;
    const orgId: string | undefined = request.params?.orgId;
    const user = request.user;
    const orgMembership = request.orgMembership;

    if (!libraryId) {
      // Route is not library-scoped; nothing to check here.
      return true;
    }
    if (!orgId || !user?.userId || !orgMembership) {
      // Misconfigured route: OrgRoleGuard must run first. Fail closed.
      throw new InternalServerErrorException('Library access check ran without organization context');
    }

    const tenantDs = await this.tenantConnectionService.getTenantConnection(orgId);

    const libraryRows = await tenantDs.query(
      `SELECT "status" FROM "libraries" WHERE "library_id"::text = $1`,
      [libraryId],
    );
    if (libraryRows.length === 0) {
      throw new NotFoundException('Library not found');
    }

    let access: LibraryAccess;
    if (orgMembership.role === OrgRole.OWNER || orgMembership.role === OrgRole.ADMIN) {
      access = { libraryId, role: 'ADMIN', isStaff: true };
    } else {
      const rows = await tenantDs.query(
        `SELECT "role" FROM "library_memberships"
         WHERE "library_id"::text = $1 AND "user_id"::text = $2 AND "status" = 'ACTIVE'`,
        [libraryId, user.userId],
      );
      if (rows.length === 0) {
        throw new ForbiddenException('Access denied: You are not a member of this library');
      }
      const role = rows[0].role === 'LIBRARIAN' ? 'LIBRARIAN' : 'READER';
      access = { libraryId, role, isStaff: role === 'LIBRARIAN' };
    }

    const requireStaff = this.reflector.getAllAndOverride<boolean>(REQUIRE_LIBRARY_STAFF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requireStaff && !access.isStaff) {
      throw new ForbiddenException('Access denied: Library staff (Librarian, Admin, or Owner) required');
    }

    request.libraryAccess = access;
    return true;
  }
}
