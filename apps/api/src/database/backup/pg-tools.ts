import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as path from 'path';
import { Client } from 'pg';
import { Env, Server } from '../servers';

type Tool = 'pg_dump' | 'pg_restore';

/** Runs a tool and returns what it printed. PG_BIN_DIR says where it is when it isn't on the PATH. */
function run(env: Env, tool: Tool, args: string[], password?: string): Promise<string> {
  const command = env.PG_BIN_DIR ? path.join(env.PG_BIN_DIR, tool) : tool;
  return new Promise((resolve, reject) => {
    // The password goes in the environment: arguments can be seen by other users of the machine.
    const child = spawn(command, args, { env: { ...process.env, PGPASSWORD: password }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let problem = '';
    child.stdout.on('data', (chunk) => (output = (output + chunk).slice(-4000)));
    child.stderr.on('data', (chunk) => (problem = (problem + chunk).slice(-4000)));
    child.on('error', (err: NodeJS.ErrnoException) =>
      reject(err.code === 'ENOENT' ? new Error(`${tool} was not found. Install the PostgreSQL client tools, or set PG_BIN_DIR to the folder they are in.`) : err),
    );
    child.on('close', (code) => (code === 0 ? resolve(output) : reject(new Error(`${tool} failed: ${problem.trim() || `exit code ${code}`}`))));
  });
}

export async function pgTool(env: Env, tool: Tool, server: Server, args: string[]): Promise<void> {
  await run(env, tool, ['--host', server.host, '--port', String(server.port), '--username', server.user, '--no-password', ...args], server.password);
}

/**
 * Refuses tools of another major version than the server. A newer pg_dump would work, but what it
 * makes may not go back into this server, and nobody should learn that when they need the backup.
 */
export async function checkVersions(env: Env, tool: Tool, server: Server, database: string): Promise<void> {
  const ofTool = Number(/(\d+)/.exec((await run(env, tool, ['--version'])).replace(/^\D+/, ''))?.[1]);
  const { rows } = await withClient(server, database, (db) => db.query(`SELECT current_setting('server_version_num')::int / 10000 AS "major"`));
  if (ofTool !== rows[0].major) {
    throw new Error(`${tool} is version ${ofTool}, but the server is PostgreSQL ${rows[0].major}. Install the client tools of version ${rows[0].major}, and set PG_BIN_DIR to the folder they are in.`);
  }
}

export async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function withClient<T>(server: Server, database: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ ...server, database, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}
