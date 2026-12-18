import { ConfigService } from '@nestjs/config';
import { HealthService } from './health.service';
import { DataSource } from 'typeorm';

const config = (values: Record<string, string> = {}) =>
  ({ get: (key: string, fallback?: string) => values[key] ?? fallback }) as unknown as ConfigService;

describe('HealthService', () => {
  let service: HealthService;
  let isInitializedState = true;
  let mockQuery: jest.Mock;
  let mockDataSource: DataSource;

  beforeEach(() => {
    isInitializedState = true;
    mockQuery = jest.fn().mockResolvedValue([{ '?column?': 1 }]);

    mockDataSource = {
      get isInitialized() {
        return isInitializedState;
      },
      query: mockQuery,
    } as unknown as DataSource;

    service = new HealthService(mockDataSource, config());
  });

  it('should return status ok when database query succeeds', async () => {
    const result = await service.checkHealth();
    expect(result.status).toBe('ok');
    expect(result.database.controlPlane).toBe('connected');
    expect(result.database.slow).toBe(false);
    expect(typeof result.database.latencyMs).toBe('number');
    expect(result.version).toBe('0.1.0');
  });

  it('should return status down when database query fails', async () => {
    mockQuery.mockRejectedValue(new Error('Connection lost'));
    const result = await service.checkHealth();
    expect(result.status).toBe('down');
    expect(result.database.controlPlane).toBe('disconnected');
    expect(result.database.message).toBe('Connection lost');
  });

  it('should return down if DataSource is not initialized', async () => {
    isInitializedState = false;
    const result = await service.checkHealth();
    expect(result.status).toBe('down');
    expect(result.database.controlPlane).toBe('disconnected');
    expect(result.database.message).toContain('not initialized');
  });

  it('reports degraded when the database answers slowly', async () => {
    service = new HealthService(mockDataSource, config({ HEALTH_DB_SLOW_MS: '20' }));
    mockQuery.mockImplementation(() => new Promise((r) => setTimeout(() => r([{}]), 40)));
    const result = await service.checkHealth();
    expect(result.status).toBe('degraded');
    expect(result.database.controlPlane).toBe('connected');
    expect(result.database.slow).toBe(true);
    expect(result.database.message).toMatch(/responding slowly/);
  });

  it('does not hang when the database never answers', async () => {
    service = new HealthService(mockDataSource, config({ HEALTH_DB_TIMEOUT_MS: '30' }));
    mockQuery.mockReturnValue(new Promise(() => {}));
    const result = await service.checkHealth();
    expect(result.status).toBe('down');
    expect(result.database.message).toMatch(/No answer within 30 ms/);
  });
});
