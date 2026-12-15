import 'reflect-metadata';
import { isDemoSeedEnabled, validateEnvironment } from './env.validation';

describe('validateEnvironment', () => {
  const base = {
    CONTROL_PLANE_DB_HOST: 'localhost',
    CONTROL_PLANE_DB_USER: 'postgres',
    CONTROL_PLANE_DB_PASSWORD: 'postgres',
  };
  const strongSecret = 'a-unique-secret-that-is-at-least-32-characters-long';

  it('refuses to start without a JWT_SECRET', () => {
    expect(() => validateEnvironment({ ...base })).toThrow(/JWT_SECRET/);
  });

  it('refuses a JWT_SECRET shorter than 32 characters', () => {
    expect(() => validateEnvironment({ ...base, JWT_SECRET: 'short' })).toThrow(/at least 32 characters/);
  });

  it('refuses the published development secret in production', () => {
    expect(() =>
      validateEnvironment({
        ...base,
        NODE_ENV: 'production',
        JWT_SECRET: 'super_secret_jwt_key_for_development_minimum_32_characters_long',
      }),
    ).toThrow(/published development value/);
  });

  it('allows the development secret outside production', () => {
    const config = validateEnvironment({
      ...base,
      NODE_ENV: 'development',
      JWT_SECRET: 'super_secret_jwt_key_for_development_minimum_32_characters_long',
    });
    expect(config.JWT_SECRET).toBe('super_secret_jwt_key_for_development_minimum_32_characters_long');
  });

  it('accepts a strong unique secret in production', () => {
    const config = validateEnvironment({ ...base, NODE_ENV: 'production', JWT_SECRET: strongSecret });
    expect(config.JWT_SECRET).toBe(strongSecret);
  });
});

describe('isDemoSeedEnabled', () => {
  const config = (values: Record<string, string>) => ({ get: (key: string) => values[key] as any });

  it('is on by default outside production', () => {
    expect(isDemoSeedEnabled(config({ NODE_ENV: 'development' }))).toBe(true);
    expect(isDemoSeedEnabled(config({ NODE_ENV: 'test' }))).toBe(true);
  });

  it('is off by default in production', () => {
    expect(isDemoSeedEnabled(config({ NODE_ENV: 'production' }))).toBe(false);
  });

  it('follows an explicit DEMO_SEED_ENABLED either way', () => {
    expect(isDemoSeedEnabled(config({ NODE_ENV: 'production', DEMO_SEED_ENABLED: 'true' }))).toBe(true);
    expect(isDemoSeedEnabled(config({ NODE_ENV: 'development', DEMO_SEED_ENABLED: 'false' }))).toBe(false);
  });
});
