import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { BookLookupService } from '../catalog/book-lookup.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { SuggestionsController } from './suggestions.controller';
import { SuggestionsService } from './suggestions.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, NotificationsModule],
  controllers: [SuggestionsController],
  providers: [SuggestionsService, BookLookupService],
})
export class SuggestionsModule {}
