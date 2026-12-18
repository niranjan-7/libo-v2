import { TenantConnectionService } from '../../src/modules/tenant-connection/tenant-connection.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { CirculationPolicyService } from '../../src/modules/circulation/circulation-policy.service';
import { LoansService } from '../../src/modules/circulation/loans.service';
import { ReservationsService } from '../../src/modules/circulation/reservations.service';
import { CirculationOverviewService } from '../../src/modules/circulation/circulation-overview.service';
import { LoanRemindersService } from '../../src/modules/circulation/loan-reminders.service';

export interface CirculationServices {
  policy: CirculationPolicyService;
  loans: LoansService;
  reservations: ReservationsService;
  overview: CirculationOverviewService;
  reminders: LoanRemindersService;
}

/** Wires the circulation services by hand, the way the Nest module does. */
export function createCirculationServices(
  connectionService: TenantConnectionService,
  notificationsService?: NotificationsService,
  auditService?: AuditService,
): CirculationServices {
  const policy = new CirculationPolicyService(connectionService);
  const loans = new LoansService(connectionService, policy, notificationsService, auditService);
  const reservations = new ReservationsService(connectionService, policy, notificationsService, auditService);
  const overview = new CirculationOverviewService(connectionService, policy, loans, reservations);
  const reminders = new LoanRemindersService(
    connectionService,
    notificationsService ?? new NotificationsService(connectionService),
  );
  return { policy, loans, reservations, overview, reminders };
}
