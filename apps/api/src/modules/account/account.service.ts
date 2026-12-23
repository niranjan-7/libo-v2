import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccountDeletionDto, OrgRole, UserPreferences } from '@library/contracts';
import { Db } from '../../common/auth/sessions';
import { releaseCopy } from '../circulation/release-copy';
import { linkHolds } from '../family/family-rules';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';
import { CsvValue, toCsv } from '../reports/csv';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { DELETED_NAME, EXPORT_SECTIONS, FORGET_STATEMENTS } from './personal-data';

type Row = Record<string, CsvValue>;

export interface PersonalData {
  exportedAt: string;
  account: Row;
  devices: Row[];
  organizations: { name: string; role: string | null; data: Record<string, Row[]> }[];
}

interface UsersDatabase {
  organizationId: string;
  name: string;
  role: OrgRole | null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A person's own data, across every organization: a copy of it, and removing it. */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly controlPlane: DataSource,
    private readonly registry: TenantDatabaseRegistryService,
    private readonly tenants: TenantConnectionService,
  ) {}

  async export(userId: string): Promise<PersonalData> {
    const [account] = await this.controlPlane.query(
      `SELECT CASE WHEN "email" NOT LIKE '%.invalid' THEN "email" END AS "email", "display_name" AS "name", "created_at" AS "registered",
              EXISTS (SELECT 1 FROM "user_two_factor" t WHERE t."user_id" = u."user_id" AND t."enabled_at" IS NOT NULL) AS "twoStepSignIn",
              (SELECT p."value"::text FROM "user_preferences" p WHERE p."user_id" = u."user_id") AS "appSettings"
       FROM "users" u WHERE "user_id" = $1`,
      [userId],
    );
    const devices = await this.controlPlane.query(
      `SELECT "device", "created_at" AS "signedIn", "last_seen_at" AS "lastSeen" FROM "user_sessions" WHERE "user_id" = $1 ORDER BY "created_at"`,
      [userId],
    );
    const organizations: PersonalData['organizations'] = [];
    for (const { organizationId, name, role } of await this.databasesOf(userId)) {
      const data: Record<string, Row[]> = {};
      await this.tenants.withTenant(organizationId, async (db) => {
        for (const [section, sql] of Object.entries(EXPORT_SECTIONS)) data[section] = await db.query(sql, [userId]);
      });
      organizations.push({ name, role, data });
    }
    return { exportedAt: new Date().toISOString(), account, devices, organizations };
  }

  async preferences(userId: string): Promise<UserPreferences> {
    const [row] = await this.controlPlane.query(`SELECT "value" FROM "user_preferences" WHERE "user_id" = $1`, [userId]);
    return row?.value ?? {};
  }

  /** Changes only what is given, so two devices don't undo each other's settings. */
  async savePreferences(userId: string, change: UserPreferences): Promise<UserPreferences> {
    const [row] = await this.controlPlane.query(
      `INSERT INTO "user_preferences" AS p ("user_id", "value") VALUES ($1, $2::jsonb)
       ON CONFLICT ("user_id") DO UPDATE SET "value" = p."value" || EXCLUDED."value", "updated_at" = NOW() RETURNING "value"`,
      [userId, JSON.stringify(change)],
    );
    return row.value;
  }

  /** The same data as one table, for a spreadsheet: a line for every detail of every record. */
  toCsv({ account, devices, organizations }: PersonalData): string {
    const lines: CsvValue[][] = [];
    const add = (organization: string, section: string, rows: Row[]) =>
      rows.forEach((row, i) => Object.entries(row).forEach(([field, value]) => {
        if (value !== null) lines.push([organization, section, i + 1, field, value]);
      }));
    add('', 'Account', [account]);
    add('', 'Signed-in devices', devices);
    for (const { name, data } of organizations) {
      for (const [section, rows] of Object.entries(data)) add(name, section, rows);
    }
    return toCsv(['Organization', 'Section', 'Record', 'Detail', 'Value'], lines);
  }

  async deletionCheck(userId: string): Promise<AccountDeletionDto> {
    const result: AccountDeletionDto = { blockers: [], warnings: [] };
    for (const place of await this.databasesOf(userId)) {
      if (place.role === OrgRole.OWNER) {
        result.blockers.push(`You own ${place.name}. Hand it over to another member first, in the Organization Hub.`);
      }
      const { blockers, warnings } = await this.tenants.withTenant(place.organizationId, (db) =>
        this.check(db, place.name, userId),
      );
      result.blockers.push(...blockers);
      result.warnings.push(...warnings);
    }
    return result;
  }

  /**
   * Organizations first, the account last: if one can't be reached halfway, the person can
   * still sign in and finish. Running it again over the finished ones does nothing.
   */
  async delete(userId: string, deletedBy = userId): Promise<void> {
    const { blockers } = await this.deletionCheck(userId);
    if (blockers.length > 0) throw new ConflictException(blockers);
    const [{ email }] = await this.controlPlane.query(`SELECT "email" FROM "users" WHERE "user_id" = $1`, [userId]);

    for (const { organizationId, name } of await this.databasesOf(userId)) {
      await this.tenants.withTenant(organizationId, (db) => db.transaction(async (manager) => {
        // Something may have been lent or charged since the first look.
        const recheck = await this.check(manager, name, userId);
        if (recheck.blockers.length > 0) throw new ConflictException(recheck.blockers);

        const [holds] = await manager.query(
          `UPDATE "reservations" SET "status" = 'CANCELLED', "cancelled_at" = NOW()
           WHERE "reader_user_id" = $1 AND "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')
           RETURNING "assigned_copy_id"`,
          [userId],
        );
        for (const { assigned_copy_id: copyId } of holds) {
          if (!copyId) continue;
          const [copy] = await manager.query(
            `SELECT "copy_id" AS "copyId", "edition_id" AS "editionId", "library_id" AS "libraryId"
             FROM "book_copies" WHERE "copy_id" = $1 AND "status" = 'ON_HOLD' FOR UPDATE`,
            [copyId],
          );
          if (copy) await releaseCopy(manager, copy);
        }
        for (const statement of FORGET_STATEMENTS) await manager.query(statement, [userId]);
        // Staff were told who asked to join, by name.
        await manager.query(
          `DELETE FROM "notifications" WHERE "event_type" = 'READER_ACCESS_REQUEST_PENDING' AND LOWER("payload"->>'applicantEmail') = LOWER($1)`,
          [email],
        );
      }));
    }

    await this.controlPlane.transaction(async (manager) => {
      for (const table of ['user_sessions', 'user_two_factor', 'user_preferences', 'password_resets', 'org_memberships']) {
        await manager.query(`DELETE FROM "${table}" WHERE "user_id" = $1`, [userId]);
      }
      await manager.query(`DELETE FROM "ownership_offers" WHERE "from_user_id" = $1 OR "to_user_id" = $1`, [userId]);
      await manager.query(`DELETE FROM "org_invitations" WHERE LOWER("email") = LOWER($1)`, [email]);
      await manager.query(
        `UPDATE "control_plane_audit_logs" SET "metadata" = "metadata" - 'email' WHERE LOWER("metadata"->>'email') = LOWER($1)`,
        [email],
      );
      // The row stays, empty, because audit entries point at it. The address is free to register again.
      await manager.query(
        `UPDATE "users" SET "email" = 'deleted-' || "user_id" || '@deleted.invalid', "display_name" = $2, "password_hash" = '!',
                "status" = 'DELETED', "updated_at" = NOW()
         WHERE "user_id" = $1`,
        [userId, DELETED_NAME],
      );
    });
    this.logger.log(`Account ${userId} deleted by ${deletedBy === userId ? 'its owner' : `their parent, ${deletedBy}`}`);
  }

  private async check(db: Db, place: string, userId: string): Promise<AccountDeletionDto> {
    const [row] = await db.query(
      `SELECT (SELECT COUNT(*)::int FROM "loans" WHERE "reader_user_id" = $1 AND "status" IN ('ACTIVE', 'OVERDUE')) AS "loans",
              (SELECT COALESCE(SUM("outstanding_amount"), 0)::float FROM "fines"
               WHERE "reader_user_id" = $1 AND "status" IN ('UNPAID', 'PARTIALLY_PAID')) AS "owed",
              (SELECT COUNT(*)::int FROM "reservations"
               WHERE "reader_user_id" = $1 AND "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')) AS "holds",
              (SELECT string_agg(p."display_name", ', ' ORDER BY p."display_name") FROM "family_links" f
               JOIN "reader_profiles" p ON p."user_id" = f."child_user_id"
               WHERE f."guardian_user_id" = $1 AND NOT f."own_sign_in" AND ${linkHolds('f')}) AS "children",
              (SELECT string_agg("currency_code" || ' ' || "balance_cache", ', ') FROM "wallets" WHERE "user_id" = $1 AND "balance_cache" > 0) AS "wallet"`,
      [userId],
    );
    return {
      blockers: [
        ...(row.loans > 0 ? [`${place}: ${plural(row.loans, 'book')} still to return.`] : []),
        ...(row.owed > 0 ? [`${place}: ${row.owed.toFixed(2)} in fines still to pay.`] : []),
        ...(row.children ? [`${place}: you look after the card of ${row.children}. Delete it under Family first, or ask the library to give them their own sign-in.`] : []),
      ],
      warnings: [
        ...(row.holds > 0 ? [`${place}: ${plural(row.holds, 'hold')} will be cancelled.`] : []),
        ...(row.wallet ? [`${place}: the ${row.wallet} in your wallet will be lost.`] : []),
      ],
    };
  }

  /**
   * Every organization that knows this person. Someone who only asked to join isn't on the
   * list of members, so each database is asked, one at a time: only so many can be open at once.
   */
  private async databasesOf(userId: string): Promise<UsersDatabase[]> {
    const organizations: { id: string; name: string; role: OrgRole | null }[] = await this.controlPlane.query(
      `SELECT o."organization_id" AS "id", o."name", m."role"
       FROM "organizations" o LEFT JOIN "org_memberships" m ON m."organization_id" = o."organization_id" AND m."user_id" = $1
       WHERE o."status" NOT IN ('PROVISIONING', 'DISCARDING')
       ORDER BY o."name"`,
      [userId],
    );
    const healthy = new Set(await this.registry.listHealthyOrganizationIds());
    const found: UsersDatabase[] = [];
    for (const { id, name, role } of organizations) {
      if (!healthy.has(id)) {
        if (!role) continue;
        throw new ServiceUnavailableException(`${name} can't be reached right now. Please try again later.`);
      }
      try {
        const [{ known }] = await this.tenants.withTenant(id, (db) => db.query(
          `SELECT EXISTS (SELECT 1 FROM "reader_profiles" WHERE "user_id" = $1)
               OR EXISTS (SELECT 1 FROM "reader_access_requests" WHERE "user_id" = $1) AS "known"`,
          [userId],
        ));
        if (role || known) found.push({ organizationId: id, name, role });
      } catch (err) {
        if (role) throw err;
        // One broken database must not stop everyone else's downloads and deletions.
        this.logger.error(
          `Organization ${id} was skipped for account ${userId}: ${(err as Error).message}. If they had asked to join it, that request is still there.`,
        );
      }
    }
    return found;
  }
}
