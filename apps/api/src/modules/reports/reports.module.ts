import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditModule } from '../audit/audit.module';
import { EmailModule } from '../email/email.module';
import { ReportSchedulesController } from './report-schedules.controller';
import { ReportSchedulesService } from './report-schedules.service';
import { TrendsService } from './trends.service';
import { ReportsController, TrendsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, EmailModule],
  controllers: [ReportsController, TrendsController, ReportSchedulesController],
  providers: [ReportsService, TrendsService, ReportSchedulesService, OrgRoleGuard],
  exports: [ReportSchedulesService],
})
export class ReportsModule {}
