import * as path from 'path';
import { Client, escapeIdentifier as id } from 'pg';
import { migrateEverything, migrateTenants } from '../migrate';
import { adminDatabase, controlPlaneName, controlPlaneServer, Env, Server, tenantServer } from '../servers';
import { BackupFile, openBackup, stamp } from './backup';
import { checkVersions, pgTool, withClient } from './pg-tools';

type Say = (line: string) => void;
const quiet: Say = () => undefined;

interface Loaded {
  server: Server;
  database: string;
  fresh: string;
}

/** PostgreSQL cuts longer names off, which could make two of them the same. */
const named = (database: string, kind: 'new' | 'old', at: string) => `${database.slice(0, 63 - 5 - at.length)}_${kind}_${at}`;
const exists = async (db: Client, database: string) => !!(await db.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [database])).rowCount;

/** A name to keep the replaced database under. Two restores in the same second need two of them. */
async function nameForOld(db: Client, database: string, at: string): Promise<string> {
  let name = named(database, 'old', at);
  for (let n = 2; await exists(db, name); n++) name = named(database, 'old', `${at}_${n}`);
  return name;
}

/** Loads one file into a new database next to the one it is for, which isn't touched. */
async function load(env: Env, folder: string, server: Server, { database, file }: BackupFile, at: string): Promise<Loaded> {
  const fresh = named(database, 'new', at);
  await checkVersions(env, 'pg_restore', server, adminDatabase(env));
  await withClient(server, adminDatabase(env), (db) => db.query(`CREATE DATABASE ${id(fresh)}`));
  const loaded = { server, database, fresh };
  try {
    await pgTool(env, 'pg_restore', server, ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', fresh, path.join(folder, file)]);
    return loaded;
  } catch (err) {
    await discard(env, [loaded]);
    throw err;
  }
}

async function discard(env: Env, loaded: Loaded[]) {
  for (const { server, fresh } of loaded) {
    await withClient(server, adminDatabase(env), (db) => db.query(`DROP DATABASE IF EXISTS ${id(fresh)} WITH (FORCE)`)).catch(() => undefined);
  }
}

/** Renames a database, putting out whoever is connected. */
async function renameDatabase(db: Client, from: string, to: string) {
  await db.query(`ALTER DATABASE ${id(from)} WITH ALLOW_CONNECTIONS false`);
  try {
    await db.query(`SELECT pg_terminate_backend("pid") FROM pg_stat_activity WHERE "datname" = $1 AND "usename" = CURRENT_USER`, [from]);
    // Those just told to stop can take a moment to leave.
    for (let tries = 0; ; tries++) {
      try {
        await db.query(`ALTER DATABASE ${id(from)} RENAME TO ${id(to)}`);
        break;
      } catch (err: any) {
        if (err.code !== '55006' || tries >= 20) throw err;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  } catch (err) {
    await db.query(`ALTER DATABASE ${id(from)} WITH ALLOW_CONNECTIONS true`);
    throw err;
  }
}

/** Puts a loaded database in place. Returns what the one before it is called now, if there was one. */
async function swap(env: Env, { server, database, fresh }: Loaded, at: string): Promise<string | null> {
  return withClient(server, adminDatabase(env), async (db) => {
    const old = (await exists(db, database)) ? await nameForOld(db, database, at) : null;
    if (old) await renameDatabase(db, database, old);
    try {
      await db.query(`ALTER DATABASE ${id(fresh)} RENAME TO ${id(database)}`);
    } catch (err) {
      if (old) {
        await db.query(`ALTER DATABASE ${id(old)} RENAME TO ${id(database)}`);
        await db.query(`ALTER DATABASE ${id(database)} WITH ALLOW_CONNECTIONS true`);
      }
      throw err;
    }
    return old;
  });
}

/**
 * Puts everything back as it was in a backup: accounts, organizations and all their databases. The
 * databases in use now are kept under another name; the names are returned. Nothing changes until
 * every file has been loaded.
 */
export async function restoreEverything(env: Env, folder: string, say: Say = quiet, now = new Date()): Promise<string[]> {
  const control = controlPlaneServer(env);
  const controlDb = controlPlaneName(env);
  const tenants = tenantServer(env);
  const running = await withClient(control, adminDatabase(env), (db) =>
    db.query(`SELECT 1 FROM pg_stat_activity WHERE "datname" = $1 AND "application_name" = 'libo-api' LIMIT 1`, [controlDb]),
  );
  if (running.rowCount) throw new Error('The API is running. Stop it first, so that nobody works in a database that is being replaced.');

  const manifest = await openBackup(folder, (m) => [m.controlPlane, ...m.organizations]);
  const at = stamp(now).replace('-', '').slice(2);
  const loaded: Loaded[] = [];
  const kept: string[] = [];
  try {
    for (const organization of manifest.organizations) {
      say(`Loading ${organization.name}`);
      loaded.push(await load(env, folder, tenants, organization, at));
    }
    say('Loading accounts and organizations');
    const plane = await load(env, folder, control, { ...manifest.controlPlane, database: controlDb }, at);
    loaded.push(plane);
    // The backup may come from another server.
    await withClient(control, plane.fresh, (db) =>
      db.query(`UPDATE "tenant_database_registry" SET "host" = $1, "port" = $2 WHERE "database_name" = ANY($3)`, [
        tenants.host,
        tenants.port,
        manifest.organizations.map((o) => o.database),
      ]),
    );
  } catch (err) {
    await discard(env, loaded);
    throw err;
  }
  try {
    while (loaded.length > 0) {
      const old = await swap(env, loaded[0], at);
      loaded.shift();
      if (old) kept.push(old);
    }
  } catch (err: any) {
    await discard(env, loaded);
    throw new Error(`Only part of the backup is in place, because of this: ${err.message}. The databases replaced so far are kept as: ${kept.join(', ') || 'none'}. Fix the cause and restore again.`);
  }
  say('Bringing the databases up to date');
  const { tenants: results } = await migrateEverything(env);
  for (const { databaseName, error } of results.filter((r) => r.status === 'failed')) say(`${databaseName} could not be upgraded: ${error}`);
  return kept;
}

/**
 * Puts one organization's database back as it was in a backup; everyone else carries on. `which` is
 * its id or short name. Accounts aren't touched. Returns what the database from before is called now.
 */
export async function restoreOrganization(env: Env, folder: string, which: string, say: Say = quiet, now = new Date()): Promise<string | null> {
  const inBackup = (o: { organizationId: string; slug: string }) => o.organizationId === which || o.slug === which;
  const manifest = await openBackup(folder, (m) => m.organizations.filter(inBackup));
  const organization = manifest.organizations.find(inBackup);
  if (!organization) throw new Error(`"${which}" is not in this backup. It has: ${manifest.organizations.map((o) => o.slug).join(', ') || 'no organizations'}.`);
  const control = controlPlaneServer(env);
  const { organizationId } = organization;
  return withClient(control, controlPlaneName(env), async (plane) => {
    const { rows } = await plane.query(`SELECT "database_name" AS "database", "host", "port" FROM "tenant_database_registry" WHERE "organization_id" = $1`, [organizationId]);
    if (!rows[0]) throw new Error(`${organization.name} no longer exists here. Restore everything instead.`);
    const { user, password } = tenantServer(env);
    const server: Server = { host: rows[0].host, port: rows[0].port, user, password };
    const at = stamp(now).replace('-', '').slice(2);
    say(`Loading ${organization.name}`);
    const loaded = await load(env, folder, server, { ...organization, database: rows[0].database }, at);
    let old: string | null;
    try {
      old = await swap(env, loaded, at);
    } catch (err) {
      await discard(env, [loaded]);
      throw err;
    }
    const [result] = await migrateTenants(env, organizationId);
    if (result?.status === 'failed') say(`It could not be upgraded and answers 503 until it is: ${result.error}`);

    // The list of all libraries is in the control plane: it has to show what is there again.
    const libraries = await withClient(server, rows[0].database, (db) => db.query(`SELECT "library_id", "name", "slug", "timezone", "status", "created_at" FROM "libraries"`));
    await plane.query('BEGIN');
    await plane.query(`DELETE FROM "libraries_directory" WHERE "organization_id" = $1`, [organizationId]);
    for (const l of libraries.rows) {
      await plane.query(
        `INSERT INTO "libraries_directory" ("library_id", "organization_id", "name", "slug", "timezone", "status", "created_at") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [l.library_id, organizationId, l.name, l.slug, l.timezone, l.status, l.created_at],
      );
    }
    await plane.query('COMMIT');
    return old;
  });
}
