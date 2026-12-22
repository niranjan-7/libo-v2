import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { CatalogImportService } from './catalog-import.service';
import { BookLookupService } from './book-lookup.service';
import { AlsoBorrowedService } from './also-borrowed.service';
import { BookAudienceService } from './book-audience.service';
import { CatalogDiscoveryService } from './catalog-discovery.service';
import { CopyBatchService } from './copy-batch.service';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [CatalogController],
  providers: [CatalogService, CatalogImportService, BookLookupService, AlsoBorrowedService, CopyBatchService, BookAudienceService, CatalogDiscoveryService, OrgRoleGuard],
  exports: [CatalogService, BookLookupService],
})
export class CatalogModule {}
