import { Injectable } from '@nestjs/common';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { CirculationPolicyService } from './circulation-policy.service';
import { LoansService } from './loans.service';
import { ReservationsService } from './reservations.service';
import {
  LoanDto,
  ReservationDto,
  CirculationDeskStatsResponse,
  LoanStatus,
  ReservationStatus,
} from '@library/contracts';

/**
 * Read-only summaries: desk counters and a reader's own loans, holds and limits.
 */
@Injectable()
export class CirculationOverviewService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    private readonly loansService: LoansService,
    private readonly reservationsService: ReservationsService,
  ) {}

  /**
   * Retrieves high-level circulation desk KPI statistics.
   */
  async getCirculationStats(
    organizationId: string,
    libraryId: string,
  ): Promise<CirculationDeskStatsResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    const loansRes = await tenantDs.query(
      `SELECT
        COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'OVERDUE')) as "activeLoansCount",
        COUNT(*) FILTER (
          WHERE status = 'OVERDUE' OR (status = 'ACTIVE' AND due_at < NOW())
        ) as "overdueLoansCount"
       FROM "loans"
       WHERE library_id = $1`,
      [libraryId],
    );

    const resRes = await tenantDs.query(
      `SELECT
        COUNT(*) FILTER (WHERE status = 'READY_FOR_PICKUP') as "readyForPickupCount",
        COUNT(*) FILTER (WHERE status IN ('WAITLISTED', 'ALLOCATED')) as "pendingReservationsCount"
       FROM "reservations"
       WHERE library_id = $1`,
      [libraryId],
    );

    return {
      activeLoansCount: parseInt(loansRes[0]?.activeLoansCount || '0', 10),
      overdueLoansCount: parseInt(loansRes[0]?.overdueLoansCount || '0', 10),
      readyForPickupCount: parseInt(resRes[0]?.readyForPickupCount || '0', 10),
      pendingReservationsCount: parseInt(resRes[0]?.pendingReservationsCount || '0', 10),
    };
  }

  /**
   * Retrieves reader-specific circulation dashboard (active loans, reservations, limits).
   */
  async getReaderCirculation(
    organizationId: string,
    libraryId: string,
    readerUserId: string,
  ): Promise<{
    activeLoans: LoanDto[];
    reservations: ReservationDto[];
    stats: {
      activeLoansCount: number;
      maxActiveLoans: number;
      pendingReservationsCount: number;
      maxPendingReservations: number;
    };
  }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const policy = await this.policyService.forReader(tenantDs.manager, libraryId, readerUserId);
    // ACTIVE covers loans the daily sweep has already marked OVERDUE (see getLoans).
    const { items: activeLoans } = await this.loansService.getLoans(organizationId, libraryId, {
      readerUserId,
      status: LoanStatus.ACTIVE,
    });
    const { items: reservations } = await this.reservationsService.getReservations(organizationId, libraryId, {
      readerUserId,
    });

    const pendingRes = reservations.filter((r) =>
      [ReservationStatus.WAITLISTED, ReservationStatus.ALLOCATED, ReservationStatus.READY_FOR_PICKUP].includes(r.status),
    );

    return {
      activeLoans,
      reservations,
      stats: {
        activeLoansCount: activeLoans.length,
        maxActiveLoans: policy.maxActiveLoans,
        pendingReservationsCount: pendingRes.length,
        maxPendingReservations: policy.maxPendingReservations,
      },
    };
  }
}
