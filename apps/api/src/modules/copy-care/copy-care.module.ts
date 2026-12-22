import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { CopyCareController } from './copy-care.controller';
import { ReferenceController } from './reference.controller';
import { ReplacementsService } from './replacements.service';
import { StocktakesService } from './stocktakes.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, NotificationsModule],
  controllers: [CopyCareController, ReferenceController],
  providers: [ReplacementsService, StocktakesService],
})
export class CopyCareModule {}
