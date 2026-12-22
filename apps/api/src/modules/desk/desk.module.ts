import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { CirculationModule } from '../circulation/circulation.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { DeskController } from './desk.controller';
import { DeskService } from './desk.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, CirculationModule],
  controllers: [DeskController],
  providers: [DeskService],
})
export class DeskModule {}
