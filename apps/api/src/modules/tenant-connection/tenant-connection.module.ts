import { Module, Global, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { TenantConnectionService } from './tenant-connection.service';
import { TenantScopeMiddleware } from './tenant-scope.middleware';

@Global()
@Module({
  providers: [TenantConnectionService],
  exports: [TenantConnectionService],
})
export class TenantConnectionModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantScopeMiddleware).forRoutes('{*all}');
  }
}
