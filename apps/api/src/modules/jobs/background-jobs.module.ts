import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { FinesModule } from '../fines/fines.module';
import { CirculationModule } from '../circulation/circulation.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReadingModule } from '../reading/reading.module';
import { ReportsModule } from '../reports/reports.module';
import { NoticesModule } from '../notices/notices.module';
import { EventsModule } from '../events/events.module';
import { PeriodicalsModule } from '../periodicals/periodicals.module';
import { PlansModule } from '../plans/plans.module';
import { ErrorEventsModule } from '../error-events/error-events.module';
import { AuditModule } from '../audit/audit.module';
import { BackgroundJobsService } from './background-jobs.service';
import { BackgroundJobsController } from './background-jobs.controller';
import { JobsSchedulerService } from './jobs-scheduler.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
    FinesModule,
    CirculationModule,
    NotificationsModule,
    AuditModule,
    ReadingModule,
    ReportsModule,
    NoticesModule,
    PlansModule,
    EventsModule,
    PeriodicalsModule,
    ErrorEventsModule,
  ],
  providers: [BackgroundJobsService, JobsSchedulerService],
  controllers: [BackgroundJobsController],
  exports: [BackgroundJobsService, JobsSchedulerService],
})
export class BackgroundJobsModule {}
