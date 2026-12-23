import { Client } from 'pg';
import { changeOwner, MAKE_STAFF_EVERYWHERE } from '../../modules/organizations/change-owner';
import { controlPlaneName, controlPlaneServer, loadEnvFile, tenantServer } from '../servers';

/**
 * For an organization whose owner can't hand it over themselves any more. The new owner has to be a
 * member already. Whoever runs this must first make sure, outside the app, that this is right.
 *   npm run owner:change -w apps/api -- city-library person@example.com
 */
async function run() {
  const [slug, email] = process.argv.slice(2).map((value) => value.trim().toLowerCase());
  if (!slug || !email) throw new Error('Give the short name of the organization, and the email address of its new owner.');
  const env = loadEnvFile();
  const client = new Client({ ...controlPlaneServer(env), database: controlPlaneName(env) });
  await client.connect();
  try {
    const { rows: [found] } = await client.query(
      `SELECT o."organization_id" AS "organizationId", o."name", r."database_name" AS "database",
              (SELECT "user_id" FROM "users" WHERE "email" = $2) AS "userId"
       FROM "organizations" o LEFT JOIN "tenant_database_registry" r USING ("organization_id") WHERE o."slug" = $1`,
      [slug, email],
    );
    if (!found) throw new Error(`There is no organization with the short name ${slug}.`);
    const { organizationId, name, database, userId } = found;
    const db = { query: async (sql: string, values?: any[]) => (await client.query(sql, values)).rows } as Parameters<typeof changeOwner>[0];
    await client.query('BEGIN');
    if (!userId || !(await changeOwner(db, { organizationId, newOwnerId: userId, actorId: userId, how: 'OPERATOR' }))) {
      throw new Error(`${email} can't become the owner of ${name}: they own it already, or aren't an active member who has signed in before.`);
    }
    await client.query('COMMIT');
    console.log(`${email} now owns ${name}. Who owned it before is an admin; the new owner can change that under Members.`);

    const tenant = new Client({ ...tenantServer(env), database });
    try {
      await tenant.connect();
      await tenant.query(MAKE_STAFF_EVERYWHERE, [userId]);
    } catch (err) {
      console.warn(`They couldn't be put on the branches' staff lists: ${(err as Error).message}`);
    } finally {
      await tenant.end().catch(() => undefined);
    }
  } finally {
    await client.end(); // which also undoes what wasn't committed
  }
}

run().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
