import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TENANT_SCHEMA_VERSION } from '../../database/tenant/migrations';
import { TenantConnectionService } from './tenant-connection.service';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';

let status = 'HEALTHY';
const registry = {
  getRegistryEntry: jest.fn(async (orgId: string) => ({
    status,
    host: 'localhost',
    port: 5432,
    database_name: `tenant_${orgId}`,
    schema_version: TENANT_SCHEMA_VERSION,
  })),
} as unknown as TenantDatabaseRegistryService;

const config = (values: Record<string, string> = {}) =>
  ({ get: (key: string, fallback?: unknown) => values[key] ?? fallback }) as unknown as ConfigService;

describe('TenantConnectionService pools', () => {
  let initialize: jest.SpyInstance;
  let destroy: jest.SpyInstance;
  let service: TenantConnectionService;

  beforeEach(() => {
    status = 'HEALTHY';
    // Opening a pool takes a moment, like a real connection.
    initialize = jest.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function (this: any) {
      await new Promise((r) => setTimeout(r, 20));
      Object.defineProperty(this, 'isInitialized', { value: true, configurable: true });
      return this;
    });
    destroy = jest.spyOn(DataSource.prototype, 'destroy').mockImplementation(async function (this: any) {
      Object.defineProperty(this, 'isInitialized', { value: false, configurable: true });
    });
    service = new TenantConnectionService(config({ TENANT_DB_MAX_POOLS: '2', DB_CONNECT_TIMEOUT_MS: '200' }), registry);
  });

  afterEach(async () => {
    await service.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  it('opens one pool when several requests for the same org arrive together', async () => {
    const [a, b, c] = await Promise.all([
      service.getTenantConnection('org-1'),
      service.getTenantConnection('org-1'),
      service.getTenantConnection('org-1'),
    ]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('uses small pools with database timeouts', async () => {
    const ds = await service.getTenantConnection('org-1');
    const extra = (ds.options as any).extra;
    expect(extra.max).toBe(5);
    expect(extra.statement_timeout).toBe(15000);
    expect(extra.connectionTimeoutMillis).toBe(200);
  });

  it('keeps at most TENANT_DB_MAX_POOLS pools, closing the least recently used', async () => {
    await service.getTenantConnection('org-1');
    await service.getTenantConnection('org-2');
    await service.getTenantConnection('org-1'); // org-2 is now the oldest
    await service.getTenantConnection('org-3');
    expect(service.openPoolCount).toBe(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('closes pools nobody has used for a while', async () => {
    await service.getTenantConnection('org-1');
    expect(await service.closeIdlePools(Date.now() + 60_000)).toBe(0);
    expect(await service.closeIdlePools(Date.now() + 11 * 60_000)).toBe(1);
    expect(service.openPoolCount).toBe(0);
  });

  it('never closes a pool to make room while a request that used it is still running', async () => {
    let finish!: () => void;
    const request = service.runInScope(async () => {
      const db = await service.getTenantConnection('org-1');
      await new Promise<void>((resolve) => (finish = resolve)); // between two queries
      return db.isInitialized;
    });
    await service.withTenant('org-2', async () => undefined); // used later than org-1, but free
    await service.withTenant('org-3', async () => undefined);
    finish();
    expect(await request).toBe(true);
  });

  it('waits for a pool to come free when all are busy, and opens no more than allowed', async () => {
    let open = 0;
    let most = 0;
    let meet!: () => void;
    const twoAtOnce = new Promise<void>((resolve) => (meet = resolve));
    const visit = (org: string) =>
      service.withTenant(org, async (db) => {
        most = Math.max(most, ++open);
        expect(service.openPoolCount).toBeLessThanOrEqual(2);
        // The first one stays until a second is in, however slow this computer is.
        if (open === 2) meet();
        await twoAtOnce;
        await new Promise((r) => setTimeout(r, 10));
        expect(db.isInitialized).toBe(true);
        open--;
      });
    await Promise.all(['a', 'b', 'c', 'd'].map(visit));
    expect(most).toBe(2);
    expect(service.openPoolCount).toBeLessThanOrEqual(2);
  });

  it('answers 503 when no pool comes free in time, and recovers', async () => {
    const scope = service.openScope();
    await scope.run(() => service.getTenantConnection('org-1'));
    await scope.run(() => service.getTenantConnection('org-2'));
    await expect(service.getTenantConnection('org-3')).rejects.toMatchObject({ status: 503 });
    scope.end();
    await expect(service.getTenantConnection('org-3')).resolves.toBeDefined();
  });

  it("doesn't close a long-running job's pool as unused", async () => {
    await service.withTenant('org-1', async () => {
      expect(await service.closeIdlePools(Date.now() + 11 * 60_000)).toBe(0);
    });
    expect(await service.closeIdlePools(Date.now() + 11 * 60_000)).toBe(1);
  });

  it('stops using an open pool once its database is marked as failed, and resumes after', async () => {
    await service.getTenantConnection('org-1');
    status = 'MIGRATION_FAILED';
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    await expect(service.getTenantConnection('org-1')).rejects.toMatchObject({ status: 503 });
    await expect(service.getTenantConnection('org-1')).rejects.toMatchObject({ status: 503 });
    status = 'HEALTHY';
    await expect(service.getTenantConnection('org-1')).resolves.toBeDefined();
    clock.mockRestore();
  });
});
