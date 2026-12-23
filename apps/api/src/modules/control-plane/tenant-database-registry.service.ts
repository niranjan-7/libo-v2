import { Injectable, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { Client } from 'pg';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { TenantDatabaseRegistryEntity } from '../../database/control-plane/entities/tenant-registry.entity';
import { TENANT_MIGRATIONS, TENANT_SCHEMA_VERSION } from '../../database/tenant/migrations';

/** An organization still being set up after this long was left behind, for example by a restart. */
const ABANDONED_AFTER_MINUTES = 15;

/** A refused connection has an empty message and only a code. */
const reason = (err: any): string => err?.message || err?.code || String(err);

export interface TenantMigrationResult {
  organizationId: string;
  databaseName: string;
  status: 'ok' | 'failed';
  applied: number;
  error?: string;
}

@Injectable()
export class TenantDatabaseRegistryService {
  private readonly logger = new Logger(TenantDatabaseRegistryService.name);

  constructor(
    @InjectRepository(TenantDatabaseRegistryEntity)
    private readonly registryRepo: Repository<TenantDatabaseRegistryEntity>,
    private readonly controlPlaneDataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Retrieves tenant database routing entry by organization ID
   */
  async getRegistryEntry(organizationId: string): Promise<TenantDatabaseRegistryEntity | null> {
    return this.registryRepo.findOne({ where: { organization_id: organizationId } });
  }

  /**
   * Creates an organization's own database, applies every tenant migration and runs `initialize`
   * for its first rows. The registry says PROVISIONING until all of that is done, so nothing can
   * use a half-made database. If any of it fails, the database and its registry entry are removed.
   * Never accepts raw database names from the client.
   */
  async provisionTenantDatabase(
    organizationId: string,
    slug: string,
    initialize?: (tenantDb: DataSource) => Promise<void>,
  ): Promise<TenantDatabaseRegistryEntity> {
    const existing = await this.getRegistryEntry(organizationId);
    if (existing) {
      throw new ConflictException(`Tenant database already provisioned for organization ${organizationId}`);
    }

    // Generate safe, sanitized database name
    const sanitizedSlug = slug.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
    const idPrefix = organizationId.replace(/-/g, '').slice(0, 8);
    const databaseName = `tenant_${sanitizedSlug}_${idPrefix}`;
    const host = this.configService.get<string>('TENANT_DB_HOST', 'localhost');
    const port = Number(this.configService.get<number>('TENANT_DB_PORT', 5432));

    this.logger.log(`Provisioning PostgreSQL database: ${databaseName} for org: ${organizationId}`);

    // 1. Write down what is about to be created, so it can be found if this process dies
    const entry = await this.registryRepo.save(
      this.registryRepo.create({
        organization_id: organizationId,
        database_key: `key_${sanitizedSlug}_${idPrefix}`,
        host,
        port,
        database_name: databaseName,
        secret_reference: 'env:TENANT_DB_PASSWORD',
        schema_version: 'none',
        status: 'PROVISIONING',
      }),
    );

    // 2. Create it on the tenant server, which need not be the control plane's
    // Note: Database name is strictly validated alphanumeric string
    try {
      await this.onTenantServer(host, port, (client) => client.query(`CREATE DATABASE "${databaseName}"`));
    } catch (err: any) {
      this.logger.error(`Could not create ${databaseName}: ${reason(err)}`);
      // Nothing was made here. If the name was taken, that database isn't ours to drop.
      await this.registryRepo.delete(organizationId);
      throw err;
    }

    // 3. Run tenant migrations and add the first rows
    const tenantDb = this.migrationDataSource(host, port, databaseName);
    try {
      await tenantDb.initialize();
      await tenantDb.runMigrations();
      this.logger.log(`Tenant migrations successfully applied to ${databaseName}`);
      await initialize?.(tenantDb);
      entry.schema_version = await this.appliedVersion(tenantDb);
      entry.migrated_at = new Date();
      entry.status = 'HEALTHY';
      return await this.registryRepo.save(entry);
    } catch (err: any) {
      this.logger.error(`Error setting up new tenant DB ${databaseName}: ${reason(err)}`);
      if (tenantDb.isInitialized) await tenantDb.destroy().catch(() => undefined);
      // If this fails too, the entry stays as PROVISIONING for the clean-up job.
      await this.dropTenantDatabase(entry)
        .then(() => this.registryRepo.delete(organizationId))
        .catch((dropErr) => this.logger.error(`Could not remove ${databaseName}: ${reason(dropErr)}`));
      throw err;
    } finally {
      if (tenantDb.isInitialized) {
        await tenantDb.destroy();
      }
    }
  }

  /**
   * Removes an organization that never finished being set up, along with its database, which
   * frees its slug. Organizations in use are never touched: only those marked PROVISIONING, or
   * DISCARDING from an earlier attempt, are. Returns false when there was nothing to remove.
   */
  async discardUnfinishedOrganization(organizationId: string): Promise<boolean> {
    // Claimed first: from here on, setting it up can no longer succeed.
    const [, claimed] = await this.controlPlaneDataSource.query(
      `UPDATE "organizations" SET "status" = 'DISCARDING', "updated_at" = NOW()
       WHERE "organization_id" = $1 AND "status" IN ('PROVISIONING', 'DISCARDING')`,
      [organizationId],
    );
    if (!claimed) return false;
    const entry = await this.getRegistryEntry(organizationId);
    if (entry) await this.dropTenantDatabase(entry);
    // Memberships and the registry entry go with it.
    await this.controlPlaneDataSource.query(
      `DELETE FROM "organizations" WHERE "organization_id" = $1 AND "status" = 'DISCARDING'`,
      [organizationId],
    );
    this.logger.warn(`Removed organization ${organizationId}, which was never fully set up`);
    return true;
  }

  /** Removes what failed or interrupted sign-ups left behind. `slug` narrows it to one. */
  async discardAbandonedOrganizations(slug?: string): Promise<number> {
    const rows: { id: string }[] = await this.controlPlaneDataSource.query(
      `SELECT "organization_id" AS "id" FROM "organizations"
       WHERE ("status" = 'DISCARDING'
              OR ("status" = 'PROVISIONING' AND "created_at" < NOW() - make_interval(mins => $1::int)))
         AND ($2::text IS NULL OR "slug" = $2)`,
      [ABANDONED_AFTER_MINUTES, slug ?? null],
    );
    let removed = 0;
    for (const { id } of rows) {
      try {
        if (await this.discardUnfinishedOrganization(id)) removed++;
      } catch (err: any) {
        this.logger.error(`Could not remove unfinished organization ${id}: ${reason(err)}`);
      }
    }
    return removed;
  }

  /** Runs a command on a tenant server itself, for creating and dropping databases. */
  private async onTenantServer(host: string, port: number, work: (client: Client) => Promise<unknown>): Promise<void> {
    const client = new Client({
      host,
      port,
      user: this.configService.get<string>('TENANT_DB_USER', 'postgres'),
      password: this.configService.get<string>('TENANT_DB_PASSWORD', 'postgres'),
      database: this.configService.get<string>('TENANT_DB_ADMIN_DATABASE', 'postgres'),
      connectionTimeoutMillis: 10_000,
    });
    try {
      await client.connect();
      await work(client);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private dropTenantDatabase(entry: TenantDatabaseRegistryEntity): Promise<void> {
    return this.onTenantServer(entry.host, entry.port, (client) =>
      client.query(`DROP DATABASE IF EXISTS "${entry.database_name}" WITH (FORCE)`),
    );
  }

  private migrationDataSource(host: string, port: number, database: string): DataSource {
    return new DataSource({
      type: 'postgres',
      host,
      port,
      username: this.configService.get<string>('TENANT_DB_USER', 'postgres'),
      password: this.configService.get<string>('TENANT_DB_PASSWORD', 'postgres'),
      database,
      migrations: TENANT_MIGRATIONS,
      synchronize: false,
      logging: false,
    });
  }

  /** The newest migration a tenant database has, as that database itself records it. */
  private async appliedVersion(tenantDb: DataSource): Promise<string> {
    const [{ version }] = await tenantDb.query(`SELECT MAX("timestamp")::text AS "version" FROM "migrations"`);
    return version ?? 'none';
  }

  /**
   * Brings one organization's database up to date and records the outcome. When it fails, the
   * organization answers 503 until a later run succeeds, rather than running this version of the
   * API on an old schema. One that was already up to date stays available.
   * Returns how many migrations were applied.
   */
  async runTenantMigrations(organizationId: string): Promise<number> {
    const registry = await this.getRegistryEntry(organizationId);
    if (!registry) {
      throw new NotFoundException(`No tenant database registry found for org ${organizationId}`);
    }
    if (registry.status === 'PROVISIONING') {
      throw new ConflictException(`The database of organization ${organizationId} is still being set up`);
    }

    const tenantDb = this.migrationDataSource(registry.host, registry.port, registry.database_name);
    try {
      await tenantDb.initialize();
      const applied = await tenantDb.runMigrations();
      await this.registryRepo.update(organizationId, {
        schema_version: await this.appliedVersion(tenantDb),
        migrated_at: new Date(),
        last_error: null,
        ...(registry.status === 'MIGRATION_FAILED' ? { status: 'HEALTHY' } : {}),
      });
      this.logger.log(`Applied ${applied.length} migration(s) to tenant database ${registry.database_name}`);
      return applied.length;
    } catch (err: any) {
      const upToDate = registry.schema_version === TENANT_SCHEMA_VERSION;
      await this.registryRepo.update(organizationId, {
        last_error: reason(err).slice(0, 2000),
        ...(registry.status === 'HEALTHY' && !upToDate ? { status: 'MIGRATION_FAILED' } : {}),
      });
      throw err;
    } finally {
      if (tenantDb.isInitialized) {
        await tenantDb.destroy();
      }
    }
  }

  /** Organization ids of every tenant database that is ready to serve requests. */
  async listHealthyOrganizationIds(): Promise<string[]> {
    const tenants = await this.registryRepo.find({ where: { status: 'HEALTHY' } });
    return tenants.map((t) => t.organization_id);
  }

  /**
   * Applies migrations across all tenant databases, including those where it failed before.
   * One failure doesn't stop the rest. `only` narrows it to one organization.
   */
  async runMigrationsForAllTenants(only?: string): Promise<TenantMigrationResult[]> {
    const tenants = await this.registryRepo.find({
      where: { status: In(['HEALTHY', 'MIGRATION_FAILED']), ...(only && { organization_id: only }) },
      order: { created_at: 'ASC' },
    });
    const results: TenantMigrationResult[] = [];

    for (const { organization_id: organizationId, database_name: databaseName } of tenants) {
      try {
        const applied = await this.runTenantMigrations(organizationId);
        results.push({ organizationId, databaseName, status: 'ok', applied });
      } catch (err: any) {
        results.push({ organizationId, databaseName, status: 'failed', applied: 0, error: reason(err) });
      }
    }

    return results;
  }
}
