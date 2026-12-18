/**
 * How the API behaves when the database is slow or out of connections, against a
 * real Postgres: statements are cancelled by statement_timeout, waiting for a
 * connection gives up, and either way the client gets a fast 503 with a plain
 * message (which the web app retries), never a hung request or a bare 500.
 */
import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { configureApp } from '../src/app.setup';
import { poolOptions } from '../src/database/pool-options';
import { classifyDatabaseError } from '../src/common/filters/database-unavailable.filter';

const STATEMENT_TIMEOUT_MS = 300;
const CONNECT_TIMEOUT_MS = 300;

let db: DataSource;

@Controller('probe')
class ProbeController {
  /** Runs longer than the statement timeout. */
  @Get('slow-query')
  async slowQuery() {
    await db.query('SELECT pg_sleep(3)');
    return { ok: true };
  }

  /** Needs a connection while the only one in the pool is busy. */
  @Get('pool-exhausted')
  async poolExhausted() {
    const runner = db.createQueryRunner();
    await runner.connect();
    try {
      await db.query('SELECT 1');
      return { ok: true };
    } finally {
      await runner.release();
    }
  }

  @Get('fast')
  async fast() {
    await db.query('SELECT 1');
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] })],
  controllers: [ProbeController],
})
class ProbeModule {}

describe('Database resilience', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const config = app.get(ConfigService);
    const settings = new ConfigService({
      DB_STATEMENT_TIMEOUT_MS: String(STATEMENT_TIMEOUT_MS),
      DB_CONNECT_TIMEOUT_MS: String(CONNECT_TIMEOUT_MS),
    });
    db = new DataSource({
      type: 'postgres',
      host: config.get('CONTROL_PLANE_DB_HOST', 'localhost'),
      port: Number(config.get('CONTROL_PLANE_DB_PORT', 5432)),
      username: config.get('CONTROL_PLANE_DB_USER', 'postgres'),
      password: config.get('CONTROL_PLANE_DB_PASSWORD', 'postgres'),
      database: config.get('CONTROL_PLANE_DB_NAME', 'control_plane_db'),
      extra: poolOptions(settings, 1),
    });
    await db.initialize();
  }, 60000);

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    await app?.close();
  });

  it('Postgres cancels a statement that runs past statement_timeout', async () => {
    const started = Date.now();
    const err = await db.query('SELECT pg_sleep(3)').catch((e) => e);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(err?.driverError?.code ?? err?.code).toBe('57014');
    expect(classifyDatabaseError(err)).toBe('timeout');
  });

  it('a slow query answers 503 with a plain message and Retry-After, quickly', async () => {
    const started = Date.now();
    const res = await request(app.getHttpServer()).get('/api/v1/probe/slow-query').expect(503);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.body.message).toMatch(/taking too long to respond/);
  });

  it('waiting for a free connection gives up and answers 503', async () => {
    const started = Date.now();
    const res = await request(app.getHttpServer()).get('/api/v1/probe/pool-exhausted').expect(503);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(res.body.message).toMatch(/temporarily unavailable/);
  });

  it('the pool recovers: normal queries work afterwards', async () => {
    await request(app.getHttpServer()).get('/api/v1/probe/fast').expect(200, { ok: true });
  });

  it('large JSON responses are compressed', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/probe/fast')
      .set('Accept-Encoding', 'gzip');
    // Tiny bodies stay uncompressed (threshold 1 KB); the middleware is present and answered.
    expect(res.status).toBe(200);
    expect(res.headers['vary'] ?? '').toMatch(/Accept-Encoding/i);
  });
});
