import { Client, escapeIdentifier as id, escapeLiteral as text } from 'pg';
import { controlPlaneName, controlPlaneServer, Env, Server, tenantServer } from './servers';

/** Hands over what is in a database, except what belongs to extensions. Sequences of a table go with it. */
const handOver = (role: string) => `
  DO $do$
  DECLARE item RECORD;
  BEGIN
    FOR item IN
      SELECT CASE c."relkind" WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END AS "kind", c."oid"::regclass::text AS "name"
      FROM pg_class c
      WHERE c."relnamespace" = 'public'::regnamespace AND c."relkind" IN ('r', 'p', 'v', 'm', 'S')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d."objid" = c."oid" AND d."classid" = 'pg_class'::regclass AND d."deptype" IN ('e', 'a', 'i'))
      UNION ALL
      SELECT 'ROUTINE', p."oid"::regprocedure::text FROM pg_proc p
      WHERE p."pronamespace" = 'public'::regnamespace
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d."objid" = p."oid" AND d."classid" = 'pg_proc'::regclass AND d."deptype" = 'e')
      UNION ALL
      SELECT 'TYPE', t."oid"::regtype::text FROM pg_type t
      WHERE t."typnamespace" = 'public'::regnamespace AND t."typtype" IN ('e', 'd')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d."objid" = t."oid" AND d."classid" = 'pg_type'::regclass AND d."deptype" = 'e')
    LOOP
      EXECUTE format('ALTER %s %s OWNER TO %I', item."kind", item."name", ${text(role)});
    END LOOP;
  END $do$`;

async function connected<T>(server: Server, database: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ ...server, database, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Makes the logins in the settings able to create databases and nothing more, creates the control
 * plane's database if there is none, and gives them the databases that are already there. Safe to
 * run again. `admin` is a login that may create roles, such as postgres; it isn't kept.
 */
export async function limitRoles(env: Env, admin: { user: string; password: string }, say: (line: string) => void = () => undefined) {
  const control = controlPlaneServer(env);
  const tenants = tenantServer(env);
  const controlDb = controlPlaneName(env);
  const as = (server: { host: string; port: number }): Server => ({ host: server.host, port: server.port, ...admin });

  const makeRole = (server: Server) =>
    connected(as(server), 'postgres', async (db) => {
      const { rows } = await db.query(`SELECT "rolsuper" FROM pg_roles WHERE "rolname" = $1`, [server.user]);
      // Taking its rights away could lock everyone out of the server.
      if (rows[0]?.rolsuper || server.user === admin.user) {
        throw new Error(`"${server.user}" is an administrator of the database server. Choose another name, such as "libo", in CONTROL_PLANE_DB_USER and TENANT_DB_USER.`);
      }
      const rights = `LOGIN CREATEDB NOSUPERUSER NOCREATEROLE NOREPLICATION PASSWORD ${text(server.password)}`;
      await db.query(`${rows[0] ? 'ALTER' : 'CREATE'} ROLE ${id(server.user)} ${rights}`);
      say(`${rows[0] ? 'Limited' : 'Created'} the login ${server.user} on ${server.host}:${server.port}`);
    });
  await makeRole(control);
  if (tenants.user !== control.user || tenants.host !== control.host || tenants.port !== control.port) await makeRole(tenants);

  const give = async (server: { host: string; port: number }, database: string, role: string) => {
    await connected(as(server), 'postgres', (db) => db.query(`ALTER DATABASE ${id(database)} OWNER TO ${id(role)}`));
    await connected(as(server), database, async (db) => {
      await db.query(`GRANT ALL ON SCHEMA public TO ${id(role)}`);
      await db.query(handOver(role));
    });
    say(`${database} now belongs to ${role}`);
  };

  await connected(as(control), 'postgres', async (db) => {
    const { rowCount } = await db.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [controlDb]);
    if (!rowCount) await db.query(`CREATE DATABASE ${id(controlDb)} OWNER ${id(control.user)}`);
  });
  await give(control, controlDb, control.user);

  const existing = await connected(as(control), controlDb, async (db) => {
    const { rows } = await db.query(`SELECT to_regclass('public.tenant_database_registry') IS NOT NULL AS "there"`);
    if (!rows[0].there) return [];
    return (await db.query<{ name: string; host: string; port: number }>(`SELECT "database_name" AS "name", "host", "port" FROM "tenant_database_registry" WHERE "status" <> 'PROVISIONING'`)).rows;
  });
  for (const { name, host, port } of existing) await give({ host, port }, name, tenants.user);
}
