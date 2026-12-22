import { Client } from 'pg';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { LINK_MINUTES, newPasswordLink } from '../../common/auth/password-link';

dotenv.config({ path: path.resolve(__dirname, '../../../../../.env'), quiet: true } as dotenv.DotenvConfigOptions);

/**
 * For someone who forgot their password where email isn't set up. Prints a link to pass on to them,
 * so nobody else learns the new password. Whoever runs this must first make sure, outside the app,
 * that the request really comes from them.
 *   npm run password:reset -w apps/api -- person@example.com
 */
async function run() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Give the email address of the account.');
  const { href, tokenHash } = newPasswordLink(process.env.CORS_ORIGIN);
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
      `INSERT INTO "password_resets" ("token_hash", "user_id", "expires_at")
       SELECT $1, "user_id", NOW() + make_interval(mins => $3) FROM "users" WHERE "email" = $2 AND "status" = 'ACTIVE'`,
      [tokenHash, email, LINK_MINUTES],
    );
    if (!rowCount) throw new Error('No active account has that email address.');
    console.log(`Give this link to ${email}, and to nobody else. It works once, for an hour:\n\n${href}\n`);
    console.log('Using it signs out all their devices. Two-step sign-in stays on.');
  } finally {
    await db.end();
  }
}

run().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
