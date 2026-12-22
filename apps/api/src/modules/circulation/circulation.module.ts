import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { CirculationController } from './circulation.controller';
import { CirculationPolicyService } from './circulation-policy.service';
import { LoansService } from './loans.service';
import { DeskUndoService } from './desk-undo.service';
import { ReservationsService } from './reservations.service';
import { CirculationOverviewService } from './circulation-overview.service';
import { LoanRemindersService } from './loan-reminders.service';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditModule } from '../audit/audit.module';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
    NotificationsModule,
    AuditModule,
  ],
  controllers: [CirculationController],
  providers: [
    CirculationPolicyService,
    LoansService,
    DeskUndoService,
    ReservationsService,
    CirculationOverviewService,
    LoanRemindersService,
    OrgRoleGuard,
  ],
  exports: [
    CirculationPolicyService,
    LoansService,
    ReservationsService,
    CirculationOverviewService,
    LoanRemindersService,
  ],
})
export class CirculationModule {}
