import { AsyncLocalStorage } from 'async_hooks';
import { Injectable, Logger, NotFoundException, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';
import { TENANT_MIGRATIONS, TENANT_SCHEMA_VERSION } from '../../database/tenant/migrations';
import { poolOptions, poolSize } from '../../database/pool-options';
// DATE columns arrive as 'YYYY-MM-DD' text, never shifted by the server's time zone.
import '../../database/pg-date-parser';

interface TenantPool {
  dataSource: DataSource;
  lastAccessed: number;
  /** When the registry last said this database may be used. */
  checkedAt: number;
  /** Requests and jobs working with this pool right now. */
  leases: number;
  /** Just opened, and whoever asked for it hasn't picked it up yet. */
  unclaimed: boolean;
}

/** The pools one request or job has used so far. They stay open until it ends. */
interface UsageScope {
  pools: Set<TenantPool>;
  ended: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One small connection pool per organization's database, opened on first use.
 *
 * Only so many can be open at once, so opening one may mean closing another. Code keeps
 * the DataSource it was given across several queries, and between two of them the pool looks
 * idle. So each request or job runs in a scope (see `runInScope`), and a pool is never closed
 * to make room while a scope that used it is still running.
 */
@Injectable()
export class TenantConnectionService implements OnApplicationShutdown {
  private readonly logger = new Logger(TenantConnectionService.name);
  private readonly tenantPools = new Map<string, TenantPool>();
  /** Pools being opened right now, so concurrent first requests for an org share one pool. */
  private readonly opening = new Map<string, Promise<void>>();
  /** Pools being opened or closed: they hold connections but aren't in `tenantPools`. */
  private inTransition = 0;
  private readonly scopes = new AsyncLocalStorage<UsageScope>();
  /**
   * Postgres allows ~100 connections by default. Open pools x connections per pool
   * (plus the control-plane pool) must stay under that: 12 x 5 + 15 = 75 by default.
   */
  private readonly MAX_POOLS: number;
  private readonly POOL_MAX: number;
  /** A tenant pool nobody has used for this long is closed, returning its connections. */
  private readonly POOL_IDLE_CLOSE_MS: number;
  /** How long to wait for another organization's pool to come free when all are busy. */
  private readonly POOL_WAIT_MS: number;
  /** How often an open pool's status is looked up again, so a failed migration takes effect. */
  private readonly STATUS_CHECK_MS = 30_000;
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly configService: ConfigService,
    private readonly registryService: TenantDatabaseRegistryService,
  ) {
    this.MAX_POOLS = poolSize(configService, 'TENANT_DB_MAX_POOLS', 12);
    this.POOL_MAX = poolSize(configService, 'TENANT_DB_POOL_MAX', 5);
    this.POOL_IDLE_CLOSE_MS = poolSize(configService, 'TENANT_DB_POOL_IDLE_CLOSE_MS', 10 * 60 * 1000);
    this.POOL_WAIT_MS = poolSize(configService, 'DB_CONNECT_TIMEOUT_MS', 5_000);
    this.sweepTimer = setInterval(() => void this.closeIdlePools(), 60_000);
    this.sweepTimer.unref?.();
  }

  /** Number of open tenant pools (for health reporting). */
  get openPoolCount(): number {
    return this.tenantPools.size;
  }

  /**
   * Runs `work` in a scope of its own: the pools it uses stay open until it ends. For work on
   * one organization after another, and for work that goes on after the reply was sent.
   */
  async runInScope<T>(work: () => Promise<T>): Promise<T> {
    const { run, end } = this.openScope();
    try {
      return await run(work);
    } finally {
      end();
    }
  }

  /** Runs `work` with one organization's database, letting go of it straight afterwards. */
  withTenant<T>(organizationId: string, work: (db: DataSource) => Promise<T>): Promise<T> {
    return this.runInScope(async () => work(await this.getTenantConnection(organizationId)));
  }

  /** A scope whose end is decided elsewhere, such as when an HTTP reply is done. */
  openScope(): { run: <T>(work: () => T) => T; end: () => void } {
    const scope: UsageScope = { pools: new Set(), ended: false };
    return {
      run: (work) => this.scopes.run(scope, work),
      end: () => {
        if (scope.ended) return;
        scope.ended = true;
        for (const pool of scope.pools) {
          pool.leases--;
          pool.lastAccessed = Date.now();
        }
        scope.pools.clear();
      },
    };
  }

  /**
   * Resolves a tenant DataSource safely using organization ID.
   * Never accepts raw database names or connection strings from the client.
   */
  async getTenantConnection(organizationId: string): Promise<DataSource> {
    for (;;) {
      const pool = this.tenantPools.get(organizationId);
      if (pool?.dataSource.isInitialized) {
        // No await between finding the pool and claiming it, or it could be closed in between.
        this.claim(pool);
        if (Date.now() - pool.checkedAt >= this.STATUS_CHECK_MS) {
          pool.checkedAt = Date.now();
          await this.servableRegistry(organizationId);
        }
        return pool.dataSource;
      }
      if (pool) this.tenantPools.delete(organizationId);

      // Several requests can arrive before the first pool finishes opening: share that one.
      let opening = this.opening.get(organizationId);
      if (!opening) {
        opening = this.openPool(organizationId).finally(() => this.opening.delete(organizationId));
        this.opening.set(organizationId, opening);
      }
      await opening;
    }
  }

  private claim(pool: TenantPool): void {
    pool.unclaimed = false;
    pool.lastAccessed = Date.now();
    const scope = this.scopes.getStore();
    if (scope && !scope.ended && !scope.pools.has(pool)) {
      scope.pools.add(pool);
      pool.leases++;
    }
  }

  /** The registry entry of a database that may be used now; otherwise a 404 or 503. */
  private async servableRegistry(organizationId: string) {
    const registry = await this.registryService.getRegistryEntry(organizationId);
    if (!registry) {
      throw new NotFoundException(`No tenant database found for organization ${organizationId}`);
    }
    if (registry.status !== 'HEALTHY') {
      this.logger.warn(`Organization ${organizationId} was refused: its database is ${registry.status}`);
      const stale = this.tenantPools.get(organizationId);
      if (stale) stale.checkedAt = 0; // ask again next time, so a repaired database is back at once
      throw new ServiceUnavailableException(
        "This organization's database is being set up or repaired. Please try again later.",
      );
    }
    return registry;
  }

  private async openPool(organizationId: string): Promise<void> {
    // 1. Verify organization registry status in Control Plane
    const registry = await this.servableRegistry(organizationId);
    if (registry.schema_version !== TENANT_SCHEMA_VERSION) {
      this.logger.warn(
        `${registry.database_name} is at schema ${registry.schema_version}, this version of the API expects ${TENANT_SCHEMA_VERSION}. Run migration:tenant:run.`,
      );
    }

    // 2. Stay within the limit on open pools
    await this.reserveSlot();
    try {
      this.logger.log(`Opening pooled connection for tenant database: ${registry.database_name}`);

      // 3. Connect to isolated tenant database
      const dataSource = new DataSource({
        type: 'postgres',
        host: registry.host,
        port: registry.port,
        username: this.configService.get<string>('TENANT_DB_USER', 'postgres'),
        password: this.configService.get<string>('TENANT_DB_PASSWORD', 'postgres'),
        database: registry.database_name,
        migrations: TENANT_MIGRATIONS,
        synchronize: false, // Strict requirement: no synchronize in production
        logging: false,
        extra: poolOptions(this.configService, this.POOL_MAX),
      });

      await dataSource.initialize();
      const now = Date.now();
      this.tenantPools.set(organizationId, { dataSource, lastAccessed: now, checkedAt: now, leases: 0, unclaimed: true });
    } finally {
      this.inTransition--;
    }
  }

  /** Waits until one more pool may be opened, closing the longest unused one if needed. */
  private async reserveSlot(): Promise<void> {
    const deadline = Date.now() + this.POOL_WAIT_MS;
    while (this.tenantPools.size + this.inTransition >= this.MAX_POOLS) {
      if (await this.closeOldestFreePool()) continue;
      if (Date.now() >= deadline) {
        this.logger.warn(`All ${this.MAX_POOLS} tenant pools are busy. Consider raising TENANT_DB_MAX_POOLS.`);
        throw new ServiceUnavailableException('The library is very busy right now. Please try again in a moment.');
      }
      await sleep(25);
    }
    this.inTransition++;
  }

  private isBusy(pool: TenantPool): boolean {
    if (pool.leases > 0 || pool.unclaimed) return true;
    // Work outside any scope is only seen while it has a connection or waits for one.
    const pg = (pool.dataSource.driver as { master?: { totalCount: number; idleCount: number; waitingCount: number } }).master;
    return !!pg && (pg.totalCount > pg.idleCount || pg.waitingCount > 0);
  }

  /** Closes tenant pools that haven't been used recently. */
  async closeIdlePools(now = Date.now()): Promise<number> {
    let closed = 0;
    for (const [orgId, pool] of [...this.tenantPools.entries()]) {
      if (now - pool.lastAccessed >= this.POOL_IDLE_CLOSE_MS && !this.isBusy(pool)) {
        await this.closeTenantPool(orgId).catch((err) =>
          this.logger.error(`Error closing idle pool for org ${orgId}: ${err?.message}`),
        );
        closed++;
      }
    }
    return closed;
  }

  /** Makes room by closing the pool unused for longest. False when every pool is busy. */
  private async closeOldestFreePool(): Promise<boolean> {
    const free = [...this.tenantPools.entries()].filter(([, pool]) => !this.isBusy(pool));
    if (free.length === 0) return false;
    const [oldest] = free.reduce((a, b) => (b[1].lastAccessed < a[1].lastAccessed ? b : a));
    await this.closeTenantPool(oldest).catch((err) =>
      this.logger.error(`Error closing pool for org ${oldest}: ${err?.message}`),
    );
    return true;
  }

  /**
   * Gracefully shuts down and removes an active tenant connection pool
   */
  async closeTenantPool(organizationId: string): Promise<void> {
    const entry = this.tenantPools.get(organizationId);
    if (!entry) return;
    // Off the list first, so nobody is handed a pool that is closing.
    this.tenantPools.delete(organizationId);
    this.inTransition++;
    try {
      if (entry.dataSource.isInitialized) await entry.dataSource.destroy();
      this.logger.log(`Closed tenant connection pool for org: ${organizationId}`);
    } finally {
      this.inTransition--;
    }
  }

  /**
   * Shuts down all active tenant pools on application shutdown
   */
  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.sweepTimer);
    this.logger.log(`Closing ${this.tenantPools.size} active tenant pools...`);
    for (const [orgId, entry] of this.tenantPools.entries()) {
      try {
        if (entry.dataSource.isInitialized) {
          await entry.dataSource.destroy();
        }
      } catch (err: any) {
        this.logger.error(`Error destroying pool for org ${orgId}: ${err?.message}`);
      }
    }
    this.tenantPools.clear();
  }
}
