import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { BlindDatesController } from './blind-dates.controller';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule],
  controllers: [BlindDatesController],
})
export class BlindDatesModule {}
