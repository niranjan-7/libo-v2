import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CustomRoleDto, SaveRoleRequest } from '@library/contracts';
import { knownPermissions } from '../../common/auth/permissions';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

/** Roles a library makes itself. LibraryAccessGuard reads them on every request, so a change works at once. */
@Injectable()
export class RolesService {
  constructor(
    private readonly controlPlane: DataSource,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string): Promise<CustomRoleDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await db.query(
      `SELECT r."role_id" AS "roleId", r."name", r."permissions",
              COALESCE((SELECT json_agg(json_build_object('userId', m."user_id", 'name', COALESCE(p."display_name", 'Reader')) ORDER BY p."display_name")
                        FROM "library_memberships" m LEFT JOIN "reader_profiles" p ON p."user_id" = m."user_id"
                        WHERE m."custom_role_id" = r."role_id" AND m."status" = 'ACTIVE' AND m."role" = 'READER'), '[]') AS "members"
       FROM "custom_roles" r WHERE r."library_id" = $1 ORDER BY LOWER(r."name")`,
      [libraryId],
    );
    return rows.map((r: any) => ({ ...r, permissions: knownPermissions(r.permissions) }));
  }

  async save(organizationId: string, libraryId: string, actorUserId: string, roleId: string | null, dto: SaveRoleRequest) {
    const permissions = knownPermissions(dto.permissions);
    try {
      return await this.change(organizationId, async (manager) => {
        const before = roleId ? await this.lock(manager, libraryId, roleId) : null;
        const [saved] = roleId
          ? (
              await manager.query(
                `UPDATE "custom_roles" SET "name" = $2, "permissions" = $3, "updated_at" = NOW() WHERE "role_id" = $1 RETURNING "role_id"`,
                [roleId, dto.name, permissions],
              )
            )[0]
          : await manager.query(
              `INSERT INTO "custom_roles" ("library_id", "name", "permissions") VALUES ($1, $2, $3) RETURNING "role_id"`,
              [libraryId, dto.name, permissions],
            );
        await this.log(manager, organizationId, libraryId, actorUserId, roleId ? 'ROLE_CHANGED' : 'ROLE_CREATED', saved.role_id, {
          oldValue: before ? { name: before.name, permissions: before.permissions } : undefined,
          newValue: { name: dto.name, permissions },
        });
        return { roleId: saved.role_id as string };
      });
    } catch (err: any) {
      if (err?.code === '23505') throw new ConflictException('There is already a role with that name.');
      throw err;
    }
  }

  /** Whoever had it is a reader again. */
  async remove(organizationId: string, libraryId: string, actorUserId: string, roleId: string): Promise<void> {
    await this.change(organizationId, async (manager) => {
      const role = await this.lock(manager, libraryId, roleId);
      await manager.query(`DELETE FROM "custom_roles" WHERE "role_id" = $1`, [roleId]);
      await this.log(manager, organizationId, libraryId, actorUserId, 'ROLE_REMOVED', roleId, {
        oldValue: { name: role.name, permissions: role.permissions },
      });
    });
  }

  async assign(organizationId: string, libraryId: string, actorUserId: string, userId: string, roleId: string | null): Promise<void> {
    if (roleId) {
      const [user] = await this.controlPlane.query(
        `SELECT u."status", m."role" FROM "users" u JOIN "org_memberships" m ON m."user_id" = u."user_id"
         WHERE u."user_id" = $1 AND m."organization_id" = $2 AND m."status" = 'ACTIVE'`,
        [userId, organizationId],
      );
      if (!user) throw new NotFoundException('That person is not a member here.');
      if (user.role !== 'MEMBER') throw new BadRequestException('Owners and admins can already do everything.');
      // Until then, whoever holds their first sign-in link could take the role over.
      if (user.status !== 'ACTIVE') throw new BadRequestException('This person has to sign in once before they can get a role.');
    }
    await this.change(organizationId, async (manager) => {
      if (roleId) await this.lock(manager, libraryId, roleId);
      const [member] = await manager.query(
        `SELECT * FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2 AND "status" = 'ACTIVE' FOR UPDATE`,
        [libraryId, userId],
      );
      if (!member) throw new NotFoundException('That person is not a member of this library.');
      if (roleId && member.role !== 'READER') throw new BadRequestException('Librarians can already do more than a custom role allows.');
      await manager.query(`UPDATE "library_memberships" SET "custom_role_id" = $3 WHERE "library_id" = $1 AND "user_id" = $2`, [
        libraryId,
        userId,
        roleId,
      ]);
      await this.log(manager, organizationId, libraryId, actorUserId, 'ROLE_ASSIGNED', userId, {
        oldValue: { roleId: member.custom_role_id },
        newValue: { roleId },
      });
    });
  }

  private async lock(manager: EntityManager, libraryId: string, roleId: string) {
    const [role] = await manager.query(`SELECT * FROM "custom_roles" WHERE "library_id" = $1 AND "role_id" = $2 FOR UPDATE`, [libraryId, roleId]);
    if (!role) throw new NotFoundException('That role is gone.');
    return role;
  }

  private async change<T>(organizationId: string, run: (manager: EntityManager) => Promise<T>): Promise<T> {
    return (await this.tenantConnectionService.getTenantConnection(organizationId)).transaction(run);
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, entityId: string,
    values: { oldValue?: Record<string, unknown>; newValue?: Record<string, unknown> },
  ) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'CUSTOM_ROLE', entityId, ...values }, manager);
  }
}
