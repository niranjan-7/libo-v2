import { Injectable, Logger, NotFoundException, UnauthorizedException, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';
import { TENANT_MIGRATIONS } from '../../database/tenant/migrations';
import { poolOptions, poolSize } from '../../database/pool-options';
// DATE columns arrive as 'YYYY-MM-DD' text, never shifted by the server's time zone.
import '../../database/pg-date-parser';

@Injectable()
export class TenantConnectionService implements OnApplicationShutdown {
  private readonly logger = new Logger(TenantConnectionService.name);
  private readonly tenantPools = new Map<string, { dataSource: DataSource; lastAccessed: number }>();
  /** Pools being opened right now, so concurrent first requests for an org share one pool. */
  private readonly opening = new Map<string, Promise<DataSource>>();
  /**
   * Postgres allows ~100 connections by default. Open pools x connections per pool
   * (plus the control-plane pool) must stay under that: 12 x 5 + 15 = 75 by default.
   */
  private readonly MAX_POOLS: number;
  private readonly POOL_MAX: number;
  /** A tenant pool nobody has used for this long is closed, returning its connections. */
  private readonly POOL_IDLE_CLOSE_MS: number;
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly configService: ConfigService,
    private readonly registryService: TenantDatabaseRegistryService,
  ) {
    this.MAX_POOLS = poolSize(configService, 'TENANT_DB_MAX_POOLS', 12);
    this.POOL_MAX = poolSize(configService, 'TENANT_DB_POOL_MAX', 5);
    this.POOL_IDLE_CLOSE_MS = poolSize(configService, 'TENANT_DB_POOL_IDLE_CLOSE_MS', 10 * 60 * 1000);
    this.sweepTimer = setInterval(() => void this.closeIdlePools(), 60_000);
    this.sweepTimer.unref?.();
  }

  /** Number of open tenant pools (for health reporting). */
  get openPoolCount(): number {
    return this.tenantPools.size;
  }

  /**
   * Resolves a tenant DataSource safely using organization ID.
   * Never accepts raw database names or connection strings from the client.
   */
  async getTenantConnection(organizationId: string): Promise<DataSource> {
    const existing = this.tenantPools.get(organizationId);
    if (existing && existing.dataSource.isInitialized) {
      existing.lastAccessed = Date.now();
      return existing.dataSource;
    }
    // Several requests can arrive before the first pool finishes opening: share that one.
    const inFlight = this.opening.get(organizationId);
    if (inFlight) return inFlight;
    const promise = this.openPool(organizationId).finally(() => this.opening.delete(organizationId));
    this.opening.set(organizationId, promise);
    return promise;
  }

  private async openPool(organizationId: string): Promise<DataSource> {
    // 1. Verify organization registry status in Control Plane
    const registry = await this.registryService.getRegistryEntry(organizationId);
    if (!registry) {
      throw new NotFoundException(`No tenant database found for organization ${organizationId}`);
    }

    if (registry.status !== 'HEALTHY') {
      throw new UnauthorizedException(`Tenant database for organization ${organizationId} is currently ${registry.status}`);
    }

    // 2. Enforce LRU cache boundary
    if (this.tenantPools.size >= this.MAX_POOLS) {
      await this.evictOldestPool();
    }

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
    this.tenantPools.set(organizationId, { dataSource, lastAccessed: Date.now() });
    return dataSource;
  }

  /** Closes tenant pools that haven't been used recently. */
  async closeIdlePools(now = Date.now()): Promise<number> {
    let closed = 0;
    for (const [orgId, entry] of [...this.tenantPools.entries()]) {
      if (now - entry.lastAccessed >= this.POOL_IDLE_CLOSE_MS) {
        await this.closeTenantPool(orgId).catch((err) =>
          this.logger.error(`Error closing idle pool for org ${orgId}: ${err?.message}`),
        );
        closed++;
      }
    }
    return closed;
  }

  /**
   * Evicts the least-recently-accessed tenant database pool
   */
  private async evictOldestPool(): Promise<void> {
    let oldestOrgId: string | null = null;
    let oldestTime = Infinity;

    for (const [orgId, entry] of this.tenantPools.entries()) {
      if (entry.lastAccessed < oldestTime) {
        oldestTime = entry.lastAccessed;
        oldestOrgId = orgId;
      }
    }

    if (oldestOrgId) {
      await this.closeTenantPool(oldestOrgId);
    }
  }

  /**
   * Gracefully shuts down and removes an active tenant connection pool
   */
  async closeTenantPool(organizationId: string): Promise<void> {
    const entry = this.tenantPools.get(organizationId);
    if (entry) {
      if (entry.dataSource.isInitialized) {
        await entry.dataSource.destroy();
      }
      this.tenantPools.delete(organizationId);
      this.logger.log(`Closed tenant connection pool for org: ${organizationId}`);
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
