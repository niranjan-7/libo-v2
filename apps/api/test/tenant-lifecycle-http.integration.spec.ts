/**
 * What happens to an organization's database when things go wrong: setting it up fails or is
 * cut off, or a migration fails. Against the real app and a real Postgres.
 */
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TENANT_MIGRATIONS, TENANT_SCHEMA_VERSION } from '../src/database/tenant/migrations';
import { TenantDatabaseRegistryService } from '../src/modules/control-plane/tenant-database-registry.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';

class Broken1799999999999 {
  name = 'Broken1799999999999';
  async up() {
    throw new Error('broken on purpose');
  }
  async down() {}
}

describe('Tenant database lifecycle', () => {
  let fx: HttpFixture;
  let controlPlane: DataSource;
  let registry: TenantDatabaseRegistryService;
  const slug = `lifecycle-${Date.now().toString(36)}`;

  beforeAll(async () => {
    fx = await createHttpFixture('lifecycle');
    controlPlane = fx.app.get(DataSource);
    registry = fx.app.get(TenantDatabaseRegistryService);
  }, 120000);

  afterAll(async () => {
    if (!fx) return;
    await controlPlane.query(`UPDATE "organizations" SET "status" = 'DISCARDING' WHERE "slug" LIKE $1`, [`${slug}%`]);
    await registry.discardAbandonedOrganizations();
    await fx.teardown();
  }, 60000);

  const create = (name: string) =>
    fx.api().post('/api/v1/organizations').set(fx.auth(fx.owner)).send({ name: 'Lifecycle', slug: name });
  const organizations = (name: string) => controlPlane.query(`SELECT * FROM "organizations" WHERE "slug" = $1`, [name]);
  const databases = async (name: string) =>
    (await controlPlane.query(`SELECT "datname" FROM "pg_database" WHERE "datname" LIKE $1`, [`tenant_${name.replace(/-/g, '_')}%`])).length;
  const entry = async (orgId = fx.orgId) => (await registry.getRegistryEntry(orgId))!;
  const mine = () => fx.api().get('/api/v1/organizations').set(fx.auth(fx.owner));

  it('removes everything when setting up fails, so the same slug works straight afterwards', async () => {
    const name = `${slug}-a`;
    TENANT_MIGRATIONS.push(Broken1799999999999 as any);
    try {
      const res = await create(name).expect(503);
      expect(res.body.message).toMatch(/couldn't be set up/);
    } finally {
      TENANT_MIGRATIONS.pop();
    }
    expect(await organizations(name)).toHaveLength(0);
    expect(await databases(name)).toBe(0);

    const { body } = await create(name).expect(201);
    expect(body.organization.status).toBe('ACTIVE');
    expect(body.libraries).toHaveLength(1);
    expect(await entry(body.organization.organizationId)).toMatchObject({
      status: 'HEALTHY',
      schema_version: TENANT_SCHEMA_VERSION,
    });
    await create(name).expect(409);
  });

  it('removes a sign-up that was cut off, but only once it is old, and never a finished one', async () => {
    const name = `${slug}-b`;
    const { body } = await create(name).expect(201);
    const id = body.organization.organizationId;
    expect(await registry.discardUnfinishedOrganization(id)).toBe(false); // in use

    // As a restart in the middle of it would leave things.
    await controlPlane.query(`UPDATE "organizations" SET "status" = 'PROVISIONING' WHERE "organization_id" = $1`, [id]);
    await controlPlane.query(`UPDATE "tenant_database_registry" SET "status" = 'PROVISIONING' WHERE "organization_id" = $1`, [id]);
    await create(name).expect(409);
    expect((await mine().expect(200)).body.map((o: any) => o.organization.organizationId)).not.toContain(id);

    await controlPlane.query(`UPDATE "organizations" SET "created_at" = NOW() - INTERVAL '1 hour' WHERE "organization_id" = $1`, [id]);
    const again = await create(name).expect(201);
    expect(again.body.organization.organizationId).not.toBe(id);
    expect(await organizations(name)).toHaveLength(1);
    expect(await databases(name)).toBe(1);
  });

  it('creates databases on the tenant server, not through the control plane', async () => {
    const config = fx.app.get(ConfigService);
    // Nothing listens on port 1. (A real ConfigService would let the environment's port win.)
    const elsewhere = {
      get: (key: string, fallback?: unknown) => (key === 'TENANT_DB_PORT' ? 1 : config.get(key, fallback)),
    } as unknown as ConfigService;
    const name = `${slug}-c`;
    const [{ id }] = await controlPlane.query(
      `INSERT INTO "organizations" ("name", "slug", "status") VALUES ('Elsewhere', $1, 'PROVISIONING') RETURNING "organization_id" AS "id"`,
      [name],
    );
    const service = new TenantDatabaseRegistryService((registry as any).registryRepo, controlPlane, elsewhere);
    await expect(service.provisionTenantDatabase(id, name)).rejects.toThrow();
    expect(await databases(name)).toBe(0);
    expect(await registry.getRegistryEntry(id)).toBeNull();
  });

  describe('when a migration fails', () => {
    const libraries = () => fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/catalog')).set(fx.auth(fx.owner));

    it('stops serving an organization left on an old schema, and resumes when it succeeds', async () => {
      await libraries().expect(200);
      await controlPlane.query(`UPDATE "tenant_database_registry" SET "schema_version" = '1700000000001' WHERE "organization_id" = $1`, [fx.orgId]);
      TENANT_MIGRATIONS.push(Broken1799999999999 as any);
      try {
        await expect(registry.runTenantMigrations(fx.orgId)).rejects.toThrow('broken on purpose');
      } finally {
        TENANT_MIGRATIONS.pop();
      }
      expect(await entry()).toMatchObject({ status: 'MIGRATION_FAILED', last_error: 'broken on purpose' });
      await fx.app.get(TenantConnectionService).closeTenantPool(fx.orgId);
      // 503, not the 401 that would sign people out of the web app.
      await libraries().expect(503);

      await registry.runTenantMigrations(fx.orgId);
      expect(await entry()).toMatchObject({ status: 'HEALTHY', schema_version: TENANT_SCHEMA_VERSION, last_error: null });
      expect((await entry()).migrated_at).toBeInstanceOf(Date);
      await libraries().expect(200);
    });

    it('keeps serving one that was already up to date', async () => {
      await controlPlane.query(`UPDATE "tenant_database_registry" SET "port" = 1 WHERE "organization_id" = $1`, [fx.otherOrgId]);
      await expect(registry.runTenantMigrations(fx.otherOrgId)).rejects.toThrow();
      await controlPlane.query(`UPDATE "tenant_database_registry" SET "port" = $2 WHERE "organization_id" = $1`, [
        fx.otherOrgId,
        (await entry()).port,
      ]);
      const after = await entry(fx.otherOrgId);
      expect(after.status).toBe('HEALTHY');
      expect(after.last_error).toBeTruthy();
    });
  });

  it('serves more organizations at once than it may have pools open', async () => {
    const tenants = fx.app.get(TenantConnectionService);
    const limit = (tenants as any).MAX_POOLS;
    (tenants as any).MAX_POOLS = 1;
    try {
      const ask = (user: typeof fx.owner, org: string, library: string) =>
        fx.api().get(fx.libPath(org, library, '/catalog')).set(fx.auth(user));
      const replies = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          i % 2 ? ask(fx.owner, fx.orgId, fx.lib1) : ask(fx.otherOwner, fx.otherOrgId, fx.otherLib),
        ),
      );
      expect(replies.map((r) => r.status)).toEqual(Array(12).fill(200));
    } finally {
      (tenants as any).MAX_POOLS = limit;
    }
  });
});
