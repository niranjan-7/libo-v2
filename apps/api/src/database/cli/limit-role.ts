import { limitRoles } from '../limit-role';
import { loadEnvFile } from '../servers';

/**
 * Sets up the database login from .env so that it can create databases, but isn't an administrator.
 *   DB_ADMIN_PASSWORD=... npm run db:role -w apps/api
 */
const env = loadEnvFile();
const password = env.DB_ADMIN_PASSWORD;
Promise.resolve()
  .then(() => {
    if (!password) throw new Error('Set DB_ADMIN_PASSWORD to the password of a database administrator (DB_ADMIN_USER, postgres when unset). It is used once and not saved.');
    return limitRoles(env, { user: env.DB_ADMIN_USER || 'postgres', password }, console.log);
  })
  .catch((err) => {
    console.error((err as Error).message || err);
    process.exit(1);
  });
