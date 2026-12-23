import { mkdir, readFile, rename, rm, stat, writeFile } from 'fs/promises';
import * as path from 'path';
import { controlPlaneName, controlPlaneServer, Env, Server, tenantServer } from '../servers';
import { checkVersions, pgTool, sha256, withClient } from './pg-tools';

export interface BackupFile {
  database: string;
  file: string;
  bytes: number;
  sha256: string;
}
export interface Manifest {
  format: 1;
  createdAt: string;
  controlPlane: BackupFile;
  organizations: (BackupFile & { organizationId: string; slug: string; name: string })[];
}
export const MANIFEST = 'manifest.json';

interface TenantRow {
  organizationId: string;
  slug: string;
  name: string;
  database: string;
  host: string;
  port: number;
}

/** 2026-12-23T10:15:30Z as 20261223-101530 */
export const stamp = (at: Date) => at.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/**
 * Writes the control plane and every organization's database into a new folder inside `into`, and
 * returns that folder. It carries another name until everything is in it, so half a backup is never
 * taken for a whole one.
 */
export async function backUp(env: Env, into: string, say: (line: string) => void = () => undefined, now = new Date()): Promise<string> {
  const folder = path.resolve(into, `libo-${stamp(now)}`);
  const unfinished = `${folder}.unfinished`;
  const control = controlPlaneServer(env);
  const controlDb = controlPlaneName(env);
  await checkVersions(env, 'pg_dump', control, controlDb);
  await mkdir(path.join(unfinished, 'organizations'), { recursive: true, mode: 0o700 });

  const dump = async (server: Server, database: string, file: string): Promise<BackupFile> => {
    const target = path.join(unfinished, file);
    await writeFile(target, '', { mode: 0o600 }); // people's data: for this user only
    await pgTool(env, 'pg_dump', server, ['--format=custom', '--no-owner', '--no-privileges', '--file', target, database]);
    const { size } = await stat(target);
    say(`  ${database}: ${(size / 1024).toFixed(0)} KB`);
    return { database, file, bytes: size, sha256: await sha256(target) };
  };
  const tenants = () =>
    withClient(control, controlDb, async (db) => {
      const { rows } = await db.query<TenantRow>(
        `SELECT "organization_id" AS "organizationId", o."slug", o."name", r."database_name" AS "database", r."host", r."port"
         FROM "tenant_database_registry" r JOIN "organizations" o USING ("organization_id")
         WHERE r."status" <> 'PROVISIONING' ORDER BY r."created_at"`,
      );
      return rows;
    });

  try {
    const organizations: Manifest['organizations'] = [];
    const dumpNew = async () => {
      for (const { organizationId, slug, name, database, host, port } of await tenants()) {
        if (organizations.some((o) => o.organizationId === organizationId)) continue;
        const { user, password } = tenantServer(env);
        organizations.push({ organizationId, slug, name, ...(await dump({ host, port, user, password }, database, `organizations/${database}.dump`)) });
      }
    };
    // The control plane after the organizations, so it knows everyone they mention. An organization
    // that joined meanwhile is in it too, so its database is fetched as well.
    await dumpNew();
    const controlPlane = await dump(control, controlDb, 'control-plane.dump');
    await dumpNew();
    const manifest: Manifest = { format: 1, createdAt: now.toISOString(), controlPlane, organizations };
    await writeFile(path.join(unfinished, MANIFEST), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    await rename(unfinished, folder);
    return folder;
  } catch (err) {
    await rm(unfinished, { recursive: true, force: true });
    throw err;
  }
}

/** Reads a backup's list, and checks that the files wanted from it are there and unchanged. */
export async function openBackup(folder: string, wanted: (m: Manifest) => BackupFile[]): Promise<Manifest> {
  let manifest: Manifest;
  try {
    manifest = JSON.parse(await readFile(path.join(folder, MANIFEST), 'utf8'));
  } catch {
    throw new Error(`${folder} is not a finished backup: it has no readable ${MANIFEST}.`);
  }
  if (manifest.format !== 1) throw new Error('This backup was made by a newer version. Restore it with that version.');
  for (const { file, sha256: expected } of wanted(manifest)) {
    const actual = await sha256(path.join(folder, file)).catch(() => null);
    if (actual !== expected) throw new Error(`${file} is ${actual ? 'damaged' : 'missing'}. Nothing was changed.`);
  }
  return manifest;
}
