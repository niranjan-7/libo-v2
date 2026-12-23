import * as dotenv from 'dotenv';
import * as path from 'path';

/** Settings as they come from the environment, for code that runs outside Nest. */
export type Env = Record<string, string | undefined>;

export interface Server {
  host: string;
  port: number;
  user: string;
  password: string;
}

/** Reads .env from where the API reads it too. Values already set in the environment win. */
export function loadEnvFile(): Env {
  dotenv.config({ path: ['.env', '../../.env'].map((file) => path.resolve(file)), quiet: true });
  return process.env;
}

export const controlPlaneServer = (env: Env): Server => ({
  host: env.CONTROL_PLANE_DB_HOST || 'localhost',
  port: Number(env.CONTROL_PLANE_DB_PORT || 5432),
  user: env.CONTROL_PLANE_DB_USER || 'postgres',
  password: env.CONTROL_PLANE_DB_PASSWORD || 'postgres',
});

export const controlPlaneName = (env: Env): string => env.CONTROL_PLANE_DB_NAME || 'control_plane_db';

/** Where new organizations' databases are made. */
export const tenantServer = (env: Env): Server => ({
  host: env.TENANT_DB_HOST || 'localhost',
  port: Number(env.TENANT_DB_PORT || 5432),
  user: env.TENANT_DB_USER || 'postgres',
  password: env.TENANT_DB_PASSWORD || 'postgres',
});

/** The database to connect to for creating, renaming and dropping others. */
export const adminDatabase = (env: Env): string => env.TENANT_DB_ADMIN_DATABASE || 'postgres';
