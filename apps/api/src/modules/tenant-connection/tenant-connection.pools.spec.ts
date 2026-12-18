import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TenantConnectionService } from './tenant-connection.service';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';

const registry = {
  getRegistryEntry: jest.fn(async (orgId: string) => ({
    status: 'HEALTHY',
    host: 'localhost',
    port: 5432,
    database_name: `tenant_${orgId}`,
  })),
} as unknown as TenantDatabaseRegistryService;

const config = (values: Record<string, string> = {}) =>
  ({ get: (key: string, fallback?: unknown) => values[key] ?? fallback }) as unknown as ConfigService;

describe('TenantConnectionService pools', () => {
  let initialize: jest.SpyInstance;
  let destroy: jest.SpyInstance;
  let service: TenantConnectionService;

  beforeEach(() => {
    // Opening a pool takes a moment, like a real connection.
    initialize = jest.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function (this: any) {
      await new Promise((r) => setTimeout(r, 20));
      Object.defineProperty(this, 'isInitialized', { value: true, configurable: true });
      return this;
    });
    destroy = jest.spyOn(DataSource.prototype, 'destroy').mockImplementation(async function (this: any) {
      Object.defineProperty(this, 'isInitialized', { value: false, configurable: true });
    });
    service = new TenantConnectionService(config({ TENANT_DB_MAX_POOLS: '2' }), registry);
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
    expect(extra.connectionTimeoutMillis).toBe(5000);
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
});
