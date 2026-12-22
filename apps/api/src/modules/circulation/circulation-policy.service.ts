import { Injectable, Optional } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { CirculationPolicyDto } from '@library/contracts';
import { ReaderPolicy, withMemberPlan } from './member-plan';
import { AuditService } from '../audit/audit.service';
import { childLimits } from '../family/family-rules';
import { UpdateCirculationPolicyDto } from './dto/circulation.dto';

export const DEFAULT_POLICY: CirculationPolicyDto = {
  loanPeriodDays: 21,
  maxExtensions: 2,
  blockRenewalWhenWaiting: true,
  renewalFineLimit: 100,
  maxActiveLoans: 5,
  maxPendingReservations: 3,
  pickupWindowHours: 72,
  currencyCode: 'INR',
  dailyOverdueFineRate: 10.0,
  loanHistoryYears: 2,
  damageFee: 100,
};

/**
 * Per-library circulation rules: loan period, limits, extensions and fine rate.
 */
@Injectable()
export class CirculationPolicyService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  /**
   * Retrieves circulation policy for a specific library branch.
   */
  async getCirculationPolicy(
    organizationId: string,
    libraryId: string,
  ): Promise<CirculationPolicyDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.getCirculationPolicyWithManager(tenantDs.manager, libraryId);
  }

  /**
   * Reads the policy inside an existing transaction.
   */
  async getCirculationPolicyWithManager(
    manager: EntityManager,
    libraryId: string,
  ): Promise<CirculationPolicyDto> {
    const rows = await manager.query(
      `SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = 'circulation_policy'`,
      [libraryId],
    );

    if (rows.length === 0 || !rows[0].value) {
      return { ...DEFAULT_POLICY };
    }

    const val = typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value;
    return {
      loanPeriodDays: val.loanPeriodDays ?? DEFAULT_POLICY.loanPeriodDays,
      maxExtensions: val.maxExtensions ?? DEFAULT_POLICY.maxExtensions,
      blockRenewalWhenWaiting: val.blockRenewalWhenWaiting ?? DEFAULT_POLICY.blockRenewalWhenWaiting,
      renewalFineLimit: val.renewalFineLimit ?? DEFAULT_POLICY.renewalFineLimit,
      maxActiveLoans: val.maxActiveLoans ?? DEFAULT_POLICY.maxActiveLoans,
      maxPendingReservations: val.maxPendingReservations ?? DEFAULT_POLICY.maxPendingReservations,
      pickupWindowHours: val.pickupWindowHours ?? DEFAULT_POLICY.pickupWindowHours,
      currencyCode: val.currencyCode ?? DEFAULT_POLICY.currencyCode,
      dailyOverdueFineRate: val.dailyOverdueFineRate ?? DEFAULT_POLICY.dailyOverdueFineRate,
      loanHistoryYears: val.loanHistoryYears ?? DEFAULT_POLICY.loanHistoryYears,
      damageFee: val.damageFee ?? DEFAULT_POLICY.damageFee,
    };
  }

  /** The rules for one reader: the library's, with their membership plan's limits and, for a child, their parent's. */
  async forReader(manager: EntityManager, libraryId: string, readerUserId: string): Promise<ReaderPolicy> {
    const policy = await withMemberPlan(manager, await this.getCirculationPolicyWithManager(manager, libraryId), libraryId, readerUserId);
    const { maxLoans, childrenOnly } = await childLimits(manager, readerUserId);
    return { ...policy, maxActiveLoans: Math.min(policy.maxActiveLoans, maxLoans ?? Infinity), childrenOnly };
  }

  /**
   * Updates circulation policy for a library branch.
   */
  async updateCirculationPolicy(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: UpdateCirculationPolicyDto,
  ): Promise<CirculationPolicyDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const current = await this.getCirculationPolicyWithManager(manager, libraryId);
      const merged: CirculationPolicyDto = {
        loanPeriodDays: dto.loanPeriodDays ?? current.loanPeriodDays,
        maxExtensions: dto.maxExtensions ?? current.maxExtensions,
        blockRenewalWhenWaiting: dto.blockRenewalWhenWaiting ?? current.blockRenewalWhenWaiting,
        renewalFineLimit: dto.renewalFineLimit ?? current.renewalFineLimit,
        maxActiveLoans: dto.maxActiveLoans ?? current.maxActiveLoans,
        maxPendingReservations: dto.maxPendingReservations ?? current.maxPendingReservations,
        pickupWindowHours: dto.pickupWindowHours ?? current.pickupWindowHours,
        currencyCode: dto.currencyCode ?? current.currencyCode,
        dailyOverdueFineRate: dto.dailyOverdueFineRate ?? current.dailyOverdueFineRate,
        loanHistoryYears: dto.loanHistoryYears ?? current.loanHistoryYears,
        damageFee: dto.damageFee ?? current.damageFee,
      };

      await manager.query(
        `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at")
         VALUES ($1, 'circulation_policy', $2, $3, NOW())
         ON CONFLICT ("library_id", "setting_key")
         DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
        [libraryId, JSON.stringify(merged), staffUserId],
      );

      await this.auditService?.log(
        organizationId,
        {
          libraryId,
          actorUserId: staffUserId,
          action: 'UPDATE_CIRCULATION_POLICY',
          entityType: 'LIBRARY',
          entityId: libraryId,
          oldValue: { ...current },
          newValue: { ...merged },
        },
        manager,
      );

      return merged;
    });
  }
}
