import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { CatalogModule } from '../catalog/catalog.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { DonationsController } from './donations.controller';
import { DonationsService } from './donations.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, CatalogModule, NotificationsModule],
  controllers: [DonationsController],
  providers: [DonationsService],
})
export class DonationsModule {}
