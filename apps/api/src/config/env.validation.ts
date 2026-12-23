import { plainToInstance } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min, MinLength, validateSync } from 'class-validator';

export enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

export class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsNumber()
  @IsOptional()
  PORT: number = 3000;

  @IsString()
  @IsOptional()
  API_PREFIX: string = '/api/v1';

  @IsString()
  @IsOptional()
  CORS_ORIGIN: string = 'http://localhost:5173';

  // Allows POST .../catalog/seed (demo books, racks, copies). Defaults to on
  // outside production and off in production.
  @IsIn(['true', 'false'])
  @IsOptional()
  DEMO_SEED_ENABLED?: string;

  // Owners and admins must use two-step sign-in. Defaults to on in production
  // and off elsewhere, so local demo accounts work with a password alone.
  @IsIn(['true', 'false'])
  @IsOptional()
  STAFF_TWO_FACTOR_REQUIRED?: string;

  // Encrypts authenticator secrets. Uses JWT_SECRET when unset; changing it
  // means everyone has to set up two-step sign-in again.
  @IsString()
  @IsOptional()
  @MinLength(32, { message: 'TWO_FACTOR_KEY must be at least 32 characters' })
  TWO_FACTOR_KEY?: string;

  // Registrations allowed from one address in 15 minutes; 30 when unset. Raise it only for
  // a day when many people sign up behind one address.
  @IsInt()
  @Min(1)
  @IsOptional()
  REGISTRATION_LIMIT?: number;

  // Set to 'false' to stop looking up book details and covers on Open Library
  // (openlibrary.org) by ISBN or title. On by default.
  @IsIn(['true', 'false'])
  @IsOptional()
  BOOK_LOOKUP_ENABLED?: string;

  // Set to 'false' to stop this instance running the scheduled circulation jobs
  // (tests and CI do; running them on several instances is safe but redundant).
  @IsIn(['true', 'false'])
  @IsOptional()
  SCHEDULED_JOBS_ENABLED?: string;

  // Email over any provider's SMTP server. Off until SMTP_HOST and EMAIL_FROM are set.
  @IsString()
  @IsOptional()
  SMTP_HOST?: string;

  @IsNumber()
  @IsOptional()
  SMTP_PORT?: number;

  @IsString()
  @IsOptional()
  SMTP_USER?: string;

  @IsString()
  @IsOptional()
  SMTP_PASSWORD?: string;

  @IsString()
  @IsOptional()
  EMAIL_FROM?: string;

  // Express "trust proxy" setting: unset when the API is reached directly,
  // e.g. 1 when behind one reverse proxy. Needed for correct client IPs.
  @IsString()
  @IsOptional()
  TRUST_PROXY?: string;

  // Control Plane DB
  @IsString()
  CONTROL_PLANE_DB_HOST: string = 'localhost';

  @IsNumber()
  @IsOptional()
  CONTROL_PLANE_DB_PORT: number = 5432;

  @IsString()
  CONTROL_PLANE_DB_USER: string = 'postgres';

  @IsString()
  CONTROL_PLANE_DB_PASSWORD: string = 'postgres';

  @IsString()
  @IsOptional()
  CONTROL_PLANE_DB_NAME: string = 'control_plane_db';

  // Tenant DB Template
  @IsString()
  @IsOptional()
  TENANT_DB_HOST: string = 'localhost';

  @IsNumber()
  @IsOptional()
  TENANT_DB_PORT: number = 5432;

  @IsString()
  @IsOptional()
  TENANT_DB_USER: string = 'postgres';

  @IsString()
  @IsOptional()
  TENANT_DB_PASSWORD: string = 'postgres';

  /** Database on the tenant server to connect to for creating and dropping others. */
  @IsString()
  @IsOptional()
  TENANT_DB_ADMIN_DATABASE: string = 'postgres';

  // Set to 'true' to bring every database up to date before the API starts. Several
  // instances starting together do it once.
  @IsIn(['true', 'false'])
  @IsOptional()
  MIGRATE_ON_START?: string;

  // Security: required, no default. A missing secret must stop startup rather
  // than fall back to a value anyone can read in the source code.
  @IsString()
  @IsNotEmpty()
  @MinLength(32, { message: 'JWT_SECRET must be at least 32 characters' })
  JWT_SECRET!: string;
}

/** Secrets that are published in this repository and must never sign production tokens. */
export const PUBLISHED_DEV_JWT_SECRETS = new Set([
  'super_secret_jwt_key_for_development_minimum_32_characters_long', // .env.example
  'dev_jwt_secret_minimum_32_characters_key_here', // former hard-coded fallback
]);

/** Database passwords from this repository's examples, and the ones people try first. */
const PUBLISHED_DB_PASSWORDS = new Set(['postgres', 'libo', 'libo_dev_password', 'password']);

export function validateEnvironment(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`)
      .join('\n  ');
    throw new Error(`Environment validation error:\n  ${details}`);
  }

  if (
    validatedConfig.NODE_ENV === Environment.Production &&
    PUBLISHED_DEV_JWT_SECRETS.has(validatedConfig.JWT_SECRET)
  ) {
    throw new Error(
      'Environment validation error: JWT_SECRET is the published development value. Set a unique secret for production.',
    );
  }

  if (validatedConfig.NODE_ENV === Environment.Production) {
    for (const name of ['CONTROL_PLANE_DB_PASSWORD', 'TENANT_DB_PASSWORD'] as const) {
      if (PUBLISHED_DB_PASSWORDS.has(validatedConfig[name])) {
        throw new Error(`Environment validation error: ${name} is a published example value. Set a unique password for production.`);
      }
    }
  }

  return validatedConfig;
}

/** Whether owners and admins must use two-step sign-in on this server. */
export function isStaffTwoFactorRequired(config: { get<T = any>(key: string): T | undefined }): boolean {
  const explicit = config.get<string>('STAFF_TWO_FACTOR_REQUIRED');
  if (explicit) return explicit === 'true';
  return config.get<string>('NODE_ENV') === Environment.Production;
}

/** Whether the demo-catalog seed endpoint is allowed on this server. */
export function isDemoSeedEnabled(config: { get<T = any>(key: string): T | undefined }): boolean {
  const explicit = config.get<string>('DEMO_SEED_ENABLED');
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  return config.get<string>('NODE_ENV') !== Environment.Production;
}
