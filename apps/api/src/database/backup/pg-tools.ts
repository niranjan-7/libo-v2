import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as path from 'path';
import { Client } from 'pg';
import { Env, Server } from '../servers';

/** Runs pg_dump or pg_restore. PG_BIN_DIR says where they are when they aren't on the PATH. */
export function pgTool(env: Env, tool: 'pg_dump' | 'pg_restore', server: Server, args: string[]): Promise<void> {
  const command = env.PG_BIN_DIR ? path.join(env.PG_BIN_DIR, tool) : tool;
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['--host', server.host, '--port', String(server.port), '--username', server.user, '--no-password', ...args], {
      // The password goes in the environment: arguments can be seen by other users of the machine.
      env: { ...process.env, PGPASSWORD: server.password },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let problem = '';
    child.stderr.on('data', (chunk) => (problem = (problem + chunk).slice(-4000)));
    child.on('error', (err: NodeJS.ErrnoException) =>
      reject(err.code === 'ENOENT' ? new Error(`${tool} was not found. Install the PostgreSQL client tools, or set PG_BIN_DIR to the folder they are in.`) : err),
    );
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${tool} failed: ${problem.trim() || `exit code ${code}`}`))));
  });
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
