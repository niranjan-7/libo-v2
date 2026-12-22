import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { PeriodicalsController } from './periodicals.controller';
import { PeriodicalsService } from './periodicals.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule],
  controllers: [PeriodicalsController],
  providers: [PeriodicalsService],
  exports: [PeriodicalsService],
})
export class PeriodicalsModule {}
