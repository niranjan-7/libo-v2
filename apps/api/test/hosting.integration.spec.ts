/** What someone who hosts this themselves relies on: the limited login, upgrades at startup, backups and restores. */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { backUp, MANIFEST } from '../src/database/backup/backup';
import { restoreEverything, restoreOrganization } from '../src/database/backup/restore';
import { CONTROL_PLANE_ENTITIES, CONTROL_PLANE_MIGRATIONS } from '../src/database/control-plane';
import { TenantDatabaseRegistryEntity } from '../src/database/control-plane/entities/tenant-registry.entity';
import { migrateEverything } from '../src/database/migrate';
import { adminDatabase, controlPlaneServer, Env, loadEnvFile } from '../src/database/servers';
import { TenantDatabaseRegistryService } from '../src/modules/control-plane/tenant-database-registry.service';

describe('Hosting it yourself', () => {
  // A control plane of its own: restoring replaces the whole of it.
  const suffix = Date.now().toString(36);
  const controlDb = `cp_hosting_${suffix}`;
  const env: Env = { ...loadEnvFile(), CONTROL_PLANE_DB_NAME: controlDb };
  const orgs = { alpha: '', beta: '' };
  const databases = { alpha: '', beta: '' };
  let folder: string;

  const query = async (database: string, sql: string, params: unknown[] = []) => {
    const db = new Client({ ...controlPlaneServer(env), database });
    await db.connect();
    try {
      return (await db.query(sql, params)).rows;
    } finally {
      await db.end();
    }
  };
  const admin = (sql: string, params?: unknown[]) => query(adminDatabase(env), sql, params);
  const books = async (org: 'alpha' | 'beta') => (await query(databases[org], `SELECT "title" FROM "books" ORDER BY 1`)).map((b) => b.title);
  const addBook = (org: 'alpha' | 'beta', title: string) => query(databases[org], `INSERT INTO "books" ("title") VALUES ($1)`, [title]);
  const ours = async () => (await admin(`SELECT datname AS "name" FROM pg_database WHERE datname LIKE $1 OR datname LIKE $2 ORDER BY 1`, [`%hosting_${suffix}%`, `%${suffix}_hosting%`])).map((d) => d.name);

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'libo-backup-'));
    await admin(`CREATE DATABASE "${controlDb}"`);
    // Three instances starting at the same moment
    const starts = await Promise.all([1, 2, 3].map(() => migrateEverything(env)));
    expect(starts.map((s) => s.controlPlane.length).sort()).toEqual([0, 0, CONTROL_PLANE_MIGRATIONS.length]);

    const { user, password, host, port } = controlPlaneServer(env);
    const plane = new DataSource({ type: 'postgres', host, port, username: user, password, database: controlDb, entities: CONTROL_PLANE_ENTITIES });
    await plane.initialize();
    const registry = new TenantDatabaseRegistryService(plane.getRepository(TenantDatabaseRegistryEntity), plane, new ConfigService(env));
    for (const org of ['alpha', 'beta'] as const) {
      const [{ id }] = await plane.query(`INSERT INTO "organizations" ("name", "slug") VALUES ($1, $2) RETURNING "organization_id" AS "id"`, [`Org ${org}`, `${suffix}-hosting-${org}`]);
      orgs[org] = id;
      databases[org] = (await registry.provisionTenantDatabase(id, `${suffix}_hosting_${org}`)).database_name;
      await query(databases[org], `INSERT INTO "libraries" ("name", "slug") VALUES ('Main', 'main')`);
      await addBook(org, `First in ${org}`);
    }
    await plane.destroy();
  }, 60_000);

  afterAll(async () => {
    for (const name of await ours()) await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await rm(folder, { recursive: true, force: true });
  }, 60_000);

  it('needs no administrator of the database server', async () => {
    const [{ super: isSuper }] = await admin(`SELECT "rolsuper" AS "super" FROM pg_roles WHERE "rolname" = CURRENT_USER`);
    if (process.env.CI) expect(isSuper).toBe(false); // someone's own server may still use postgres
  });

  it('puts one organization back, and leaves the other and the old copy alone', async () => {
    const backup = await backUp(env, folder);
    expect(await readdir(backup)).toEqual(['control-plane.dump', 'manifest.json', 'organizations']);
    await addBook('alpha', 'A mistake');
    await addBook('beta', 'Wanted');
    // Someone is still connected, as the running API would be.
    const reader = new Client({ ...controlPlaneServer(env), database: databases.alpha });
    reader.on('error', () => undefined);
    await reader.connect();

    const at = new Date();
    const old = await restoreOrganization(env, backup, `${suffix}-hosting-alpha`, undefined, at);
    expect(await books('alpha')).toEqual(['First in alpha']);
    expect(await books('beta')).toEqual(['First in beta', 'Wanted']);
    expect(await ours()).toContain(old);
    const libraries = await query(controlDb, `SELECT "name" FROM "libraries_directory" WHERE "organization_id" = $1`, [orgs.alpha]);
    expect(libraries).toEqual([{ name: 'Main' }]);
    await reader.end().catch(() => undefined);

    // Again within the same second: both databases from before are kept.
    const older = await restoreOrganization(env, backup, `${suffix}-hosting-alpha`, undefined, at);
    expect(older).not.toBe(old);
    expect(await ours()).toEqual(expect.arrayContaining([old, older]));

    await expect(restoreOrganization(env, backup, 'nobody')).rejects.toThrow(/not in this backup. It has: .*hosting-alpha/);
  }, 60_000);

  it('puts everything back, also where nothing is left', async () => {
    const backup = await backUp(env, folder, undefined, new Date(Date.now() + 5000));
    const before = { alpha: await books('alpha'), beta: await books('beta') };
    await addBook('alpha', 'Later');
    await query(controlDb, `DELETE FROM "organizations" WHERE "organization_id" = $1`, [orgs.beta]);
    await admin(`DROP DATABASE "${databases.beta}" WITH (FORCE)`);

    const kept = await restoreEverything(env, backup);
    expect(kept).toHaveLength(2); // the control plane and alpha; there was no beta to keep
    expect({ alpha: await books('alpha'), beta: await books('beta') }).toEqual(before);
    const registry = await query(controlDb, `SELECT "status" FROM "tenant_database_registry"`);
    expect(registry).toEqual([{ status: 'HEALTHY' }, { status: 'HEALTHY' }]);
  }, 60_000);

  it('changes nothing when a file is damaged, or while the API runs', async () => {
    const backup = await backUp(env, folder, undefined, new Date(Date.now() + 10_000));
    const there = await ours();
    const api = new Client({ ...controlPlaneServer(env), database: controlDb, application_name: 'libo-api' });
    await api.connect();
    await expect(restoreEverything(env, backup)).rejects.toThrow(/API is running/);
    await api.end();

    const manifest = JSON.parse(await readFile(path.join(backup, MANIFEST), 'utf8'));
    await writeFile(path.join(backup, manifest.organizations[0].file), 'not a dump');
    await expect(restoreEverything(env, backup)).rejects.toThrow(/is damaged. Nothing was changed/);
    await expect(restoreOrganization(env, backup, orgs.beta)).resolves.toBeTruthy(); // its own file is fine
    expect((await ours()).length).toBe(there.length + 1);
  }, 60_000);

  it('says so when a backup never finished', async () => {
    await expect(backUp({ ...env, PG_BIN_DIR: folder }, folder, undefined, new Date(0))).rejects.toThrow(/pg_dump was not found/);
    expect((await readdir(folder)).filter((f) => f.includes('19700101'))).toEqual([]);
    await expect(restoreEverything(env, folder)).rejects.toThrow(/not a finished backup/);
  });
});
