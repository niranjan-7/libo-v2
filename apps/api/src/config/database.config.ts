import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { CONTROL_PLANE_ENTITIES, CONTROL_PLANE_MIGRATIONS } from '../database/control-plane';
import { poolOptions, poolSize } from '../database/pool-options';
import { ConfigService } from '@nestjs/config';

export function getControlPlaneTypeOrmConfig(configService: ConfigService): TypeOrmModuleOptions {
  return {
    type: 'postgres',
    host: configService.get<string>('CONTROL_PLANE_DB_HOST', 'localhost'),
    port: Number(configService.get<number>('CONTROL_PLANE_DB_PORT', 5432)),
    username: configService.get<string>('CONTROL_PLANE_DB_USER', 'postgres'),
    password: configService.get<string>('CONTROL_PLANE_DB_PASSWORD', 'postgres'),
    database: configService.get<string>('CONTROL_PLANE_DB_NAME', 'control_plane_db'),
    entities: CONTROL_PLANE_ENTITIES,
    migrations: CONTROL_PLANE_MIGRATIONS,
    migrationsRun: false,
    synchronize: false, // Strict requirement: do not use synchronize in production
    logging: configService.get<string>('NODE_ENV') === 'development' ? ['error', 'warn'] : false,
    extra: poolOptions(configService, poolSize(configService, 'CONTROL_PLANE_DB_POOL_MAX', 15)),
  };
}
