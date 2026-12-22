import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [AuthModule, ControlPlaneModule, TenantConnectionModule],
  providers: [AccountService],
  controllers: [AccountController],
  exports: [AccountService],
})
export class AccountModule {}
