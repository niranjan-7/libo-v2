import { Client } from 'pg';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../../../../.env') });

/**
 * For someone who lost both their authenticator app and their recovery codes. Whoever runs this
 * must first make sure, outside the app, that the request really comes from them.
 *   npm run two-factor:reset -w apps/api -- person@example.com
 */
async function run() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Give the email address of the account.');
  const db = new Client({
    host: process.env.CONTROL_PLANE_DB_HOST || 'localhost',
    port: Number(process.env.CONTROL_PLANE_DB_PORT || 5432),
    user: process.env.CONTROL_PLANE_DB_USER || 'postgres',
    password: process.env.CONTROL_PLANE_DB_PASSWORD || 'postgres',
    database: process.env.CONTROL_PLANE_DB_NAME || 'control_plane_db',
  });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `DELETE FROM "user_two_factor" WHERE "user_id" = (SELECT "user_id" FROM "users" WHERE "email" = $1)`,
      [email],
    );
    // Whoever is signed in now got in before the reset.
    await db.query(`DELETE FROM "user_sessions" WHERE "user_id" = (SELECT "user_id" FROM "users" WHERE "email" = $1)`, [email]);
    console.log(rowCount ? 'Two-step sign-in is off for that account, and all its devices are signed out.' : 'That account has no two-step sign-in.');
  } finally {
    await db.end();
  }
}

run().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
