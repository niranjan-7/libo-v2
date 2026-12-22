import { Client } from 'pg';
import './env';

const controlPlane = () =>
  new Client({
    host: process.env.CONTROL_PLANE_DB_HOST || 'localhost',
    port: Number(process.env.CONTROL_PLANE_DB_PORT || 5432),
    user: process.env.CONTROL_PLANE_DB_USER || 'postgres',
    password: process.env.CONTROL_PLANE_DB_PASSWORD || 'postgres',
    database: process.env.CONTROL_PLANE_DB_NAME || 'control_plane_db',
  });

async function using<T>(client: Client, work: (client: Client) => Promise<T>): Promise<T> {
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function tenantDatabase(orgId: string): Promise<string | undefined> {
  return using(controlPlane(), async (db) => {
    const { rows } = await db.query(`SELECT "database_name" FROM "tenant_database_registry" WHERE "organization_id" = $1`, [
      orgId,
    ]);
    return rows[0]?.database_name;
  });
}

/** Moves a loan's dates back so it is `days` days overdue. There is no way to do this through the app. */
export async function makeOverdue(orgId: string, barcode: string, days: number): Promise<void> {
  const database = await tenantDatabase(orgId);
  const tenant = new Client({
    host: process.env.TENANT_DB_HOST || 'localhost',
    port: Number(process.env.TENANT_DB_PORT || 5432),
    user: process.env.TENANT_DB_USER || 'postgres',
    password: process.env.TENANT_DB_PASSWORD || 'postgres',
    database,
  });
  await using(tenant, async (db) => {
    const { rowCount } = await db.query(
      `UPDATE "loans" l
       SET "checked_out_at" = NOW() - make_interval(days => $2 + 14),
           "due_at" = NOW() - make_interval(days => $2, mins => 5)
       FROM "book_copies" c
       WHERE c."copy_id" = l."copy_id" AND c."barcode" = $1 AND l."status" = 'ACTIVE'`,
      [barcode, days],
    );
    if (rowCount !== 1) throw new Error(`Expected one active loan of ${barcode}, found ${rowCount}`);
  });
}

/** Makes someone's emailed password links as old as if the hour had passed. */
export async function expirePasswordLinks(userId: string): Promise<void> {
  await using(controlPlane(), async (db) => {
    const { rowCount } = await db.query(`UPDATE "password_resets" SET "expires_at" = NOW() WHERE "user_id" = $1`, [userId]);
    if (rowCount !== 1) throw new Error(`Expected one password link, found ${rowCount}`);
  });
}

/** Removes everything a run created: its tenant database, its organization and its accounts. */
export async function removeRun(runId: string): Promise<void> {
  if (!/^[a-z0-9]{6,}$/.test(runId)) throw new Error(`Refusing to clean up after an odd run id: "${runId}"`);
  await using(controlPlane(), async (db) => {
    const { rows } = await db.query(
      `SELECT o."organization_id", r."database_name"
       FROM "organizations" o
       LEFT JOIN "tenant_database_registry" r ON r."organization_id" = o."organization_id"
       WHERE o."slug" = $1`,
      [`e2e-${runId}`],
    );
    for (const { organization_id: orgId, database_name: database } of rows) {
      if (database) await db.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
      for (const table of ['libraries_directory', 'control_plane_audit_logs', 'org_invitations', 'organizations']) {
        await db.query(`DELETE FROM "${table}" WHERE "organization_id" = $1`, [orgId]);
      }
    }
    await db.query(`DELETE FROM "users" WHERE "email" LIKE $1`, [`e2e-${runId}-%@library.test`]);
  });
}
