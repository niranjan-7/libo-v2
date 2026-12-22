import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { CirculationModule } from '../circulation/circulation.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { KioskAdminController, KioskController } from './kiosk.controller';
import { KioskGuard } from './kiosk.guard';
import { KioskService } from './kiosk.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, CirculationModule, AuditModule],
  controllers: [KioskAdminController, KioskController],
  providers: [KioskService, KioskGuard],
})
export class KioskModule {}
