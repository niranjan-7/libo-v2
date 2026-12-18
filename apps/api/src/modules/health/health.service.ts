import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { HealthResponse } from '@library/contracts';

@Injectable()
export class HealthService {
  /** A ping slower than this marks the service "degraded". */
  private readonly slowMs: number;
  /** A ping that hasn't answered by now counts as down (the health check itself must not hang). */
  private readonly timeoutMs: number;

  constructor(
    private readonly controlPlaneDataSource: DataSource,
    configService: ConfigService,
  ) {
    this.slowMs = Number(configService.get<string>('HEALTH_DB_SLOW_MS', '250'));
    this.timeoutMs = Number(configService.get<string>('HEALTH_DB_TIMEOUT_MS', '3000'));
  }

  async checkHealth(): Promise<HealthResponse> {
    const startTime = Date.now();
    let dbStatus: 'connected' | 'disconnected' = 'disconnected';
    let latencyMs: number | undefined;
    let message: string | undefined;

    try {
      if (this.controlPlaneDataSource.isInitialized) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          this.controlPlaneDataSource.query('SELECT 1'),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`No answer within ${this.timeoutMs} ms`)), this.timeoutMs);
          }),
        ]).finally(() => clearTimeout(timer));
        latencyMs = Date.now() - startTime;
        dbStatus = 'connected';
      } else {
        message = 'DataSource is not initialized';
      }
    } catch (err: any) {
      dbStatus = 'disconnected';
      message = err?.message || 'Database connection error';
    }

    const slow = dbStatus === 'connected' && latencyMs !== undefined && latencyMs > this.slowMs;
    if (slow) message = `Database is responding slowly (${latencyMs} ms)`;

    return {
      status: dbStatus === 'connected' ? (slow ? 'degraded' : 'ok') : 'down',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV || 'development',
      version: '0.1.0',
      database: {
        controlPlane: dbStatus,
        latencyMs,
        slow,
        message,
      },
    };
  }
}
