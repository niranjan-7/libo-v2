import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { TenantDatabaseRegistryService, TenantMigrationResult } from '../modules/control-plane/tenant-database-registry.service';
import { CONTROL_PLANE_ENTITIES, CONTROL_PLANE_MIGRATIONS } from './control-plane';
import { TenantDatabaseRegistryEntity } from './control-plane/entities/tenant-registry.entity';
import { controlPlaneName, controlPlaneServer, Env } from './servers';

/** Any number, as long as nothing else locks it in the control plane's database. */
const MIGRATION_LOCK = 7_311_020_411;

/** Runs `work` while no other instance or command is migrating; waits for its turn. */
async function oneAtATime<T>(env: Env, work: () => Promise<T>): Promise<T> {
  const client = new Client({ ...controlPlaneServer(env), database: controlPlaneName(env) });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    return await work();
  } finally {
    await client.end().catch(() => undefined); // which also gives the lock back
  }
}

async function withControlPlane<T>(env: Env, work: (db: DataSource) => Promise<T>): Promise<T> {
  const { user, ...server } = controlPlaneServer(env);
  const db = new DataSource({
    type: 'postgres',
    ...server,
    username: user,
    database: controlPlaneName(env),
    entities: CONTROL_PLANE_ENTITIES,
    migrations: CONTROL_PLANE_MIGRATIONS,
    synchronize: false,
    logging: ['error'],
  });
  await db.initialize();
  try {
    return await work(db);
  } finally {
    await db.destroy();
  }
}

const upgradeControlPlane = (db: DataSource) => db.runMigrations().then((applied) => applied.map((m) => m.name));
const registryOf = (db: DataSource, env: Env) =>
  new TenantDatabaseRegistryService(db.getRepository(TenantDatabaseRegistryEntity), db, new ConfigService(env));

/** Brings the control plane up to date. Returns the names of what was applied. */
export const migrateControlPlane = (env: Env): Promise<string[]> => oneAtATime(env, () => withControlPlane(env, upgradeControlPlane));

/** Brings every organization's database up to date, or just one. A failure doesn't stop the others. */
export const migrateTenants = (env: Env, organizationId?: string): Promise<TenantMigrationResult[]> =>
  oneAtATime(env, () => withControlPlane(env, (db) => registryOf(db, env).runMigrationsForAllTenants(organizationId)));

/**
 * Both, under one lock, so that several API instances starting together do the work once. Fails only
 * when the control plane can't be upgraded: an organization whose own upgrade fails answers 503 by
 * itself, and the rest carry on.
 */
export function migrateEverything(env: Env): Promise<{ controlPlane: string[]; tenants: TenantMigrationResult[] }> {
  return oneAtATime(env, () =>
    withControlPlane(env, async (db) => ({
      controlPlane: await upgradeControlPlane(db),
      tenants: await registryOf(db, env).runMigrationsForAllTenants(),
    })),
  );
}
