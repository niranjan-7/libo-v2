import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { MemberPlanDto, MembershipPlanDto, MyPlanDto, WalletTransactionType } from '@library/contracts';
import { formatLibraryDate } from '../../common/library-date';
import { loadFineRules, planPercent, rulesOn } from '../fines/fine-rules';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { AuditService } from '../audit/audit.service';
import { CirculationPolicyService } from '../circulation/circulation-policy.service';
import { inQuietHours, validTimeZone } from '../circulation/loan-reminders.service';
import { withMemberPlan } from '../circulation/member-plan';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { WalletService } from '../wallet/wallet.service';
import { SavePlanDto } from './plans.dto';

/** How long before the end a plan can be renewed. Short, so a second click can't buy a second period. */
export const RENEW_WINDOW_DAYS = 14;
const WARN_DAYS = 7;

const PLAN = `p."plan_id" AS "planId", p."name", p."max_loans" AS "maxLoans", p."max_holds" AS "maxHolds", p."loan_days" AS "loanDays",
  p."fee"::float AS "fee", p."valid_months" AS "validMonths", p."active"`;

@Injectable()
export class PlansService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    private readonly walletService: WalletService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string, openOnly = false): Promise<MembershipPlanDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const today = (await loadLibraryCalendar(db, libraryId)).localDate(new Date());
    const rules = rulesOn(await loadFineRules(db, libraryId), today);
    const plans: Omit<MembershipPlanDto, 'lateFinePercent'>[] = await db.query(
      `SELECT ${PLAN}, (SELECT COUNT(*)::int FROM "library_memberships" m WHERE m."plan_id" = p."plan_id") AS "members"
       FROM "membership_plans" p WHERE p."library_id" = $1 AND (p."active" OR NOT $2) ORDER BY p."active" DESC, p."fee", p."name"`,
      [libraryId, openOnly],
    );
    return plans.map((p) => ({ ...p, lateFinePercent: planPercent(rules, p.planId) }));
  }

  async save(organizationId: string, libraryId: string, actorUserId: string, planId: string | null, dto: SavePlanDto) {
    return this.change(organizationId, async (manager) => {
      const values = [libraryId, dto.name, dto.maxLoans, dto.maxHolds, dto.loanDays, dto.fee, dto.validMonths];
      if (planId) await this.lock(manager, libraryId, planId);
      const [saved] = planId
        ? (
            await manager.query(
              `UPDATE "membership_plans" SET "name" = $2, "max_loans" = $3, "max_holds" = $4, "loan_days" = $5, "fee" = $6,
                 "valid_months" = $7, "updated_at" = NOW() WHERE "library_id" = $1 AND "plan_id" = $8 RETURNING "plan_id"`,
              [...values, planId],
            )
          )[0]
        : await manager.query(
            `INSERT INTO "membership_plans" ("library_id", "name", "max_loans", "max_holds", "loan_days", "fee", "valid_months")
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING "plan_id"`,
            values,
          );
      await this.log(manager, organizationId, libraryId, actorUserId, planId ? 'PLAN_CHANGED' : 'PLAN_CREATED', saved.plan_id, { ...dto });
      return { planId: saved.plan_id as string };
    });
  }

  /** Closing keeps the plan for whoever has it, or a book borrowed on it; any other is deleted when closed. */
  async setOpen(organizationId: string, libraryId: string, actorUserId: string, planId: string, open: boolean): Promise<void> {
    await this.change(organizationId, async (manager) => {
      await this.lock(manager, libraryId, planId);
      const [{ used }] = await manager.query(
        `SELECT EXISTS (SELECT 1 FROM "library_memberships" WHERE "plan_id" = $1)
             OR EXISTS (SELECT 1 FROM "loans" WHERE "plan_id" = $1 AND "status" IN ('ACTIVE', 'OVERDUE')) AS "used"`,
        [planId],
      );
      if (!open && !used) await manager.query(`DELETE FROM "membership_plans" WHERE "plan_id" = $1`, [planId]);
      else await manager.query(`UPDATE "membership_plans" SET "active" = $2, "updated_at" = NOW() WHERE "plan_id" = $1`, [planId, open]);
      await this.log(manager, organizationId, libraryId, actorUserId, open ? 'PLAN_REOPENED' : 'PLAN_CLOSED', planId, {});
    });
  }

  async mine(organizationId: string, libraryId: string, userId: string): Promise<MyPlanDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const base = await this.policyService.getCirculationPolicy(organizationId, libraryId);
    const { plan } = await withMemberPlan(db, base, libraryId, userId);
    const plans = await this.list(organizationId, libraryId, true);
    const wallet = await this.walletService.getWallet(organizationId, libraryId, userId);
    return {
      current: plan,
      canRenew: !!plan && plans.some((p) => p.planId === plan.planId) && renewable(plan),
      plans,
      walletBalance: wallet.balance,
      currencyCode: wallet.currencyCode,
    };
  }

  /** The reader takes or renews a plan, and its fee comes out of their own wallet. */
  async choose(organizationId: string, libraryId: string, userId: string, planId: string): Promise<MemberPlanDto> {
    return this.change(organizationId, async (manager) => {
      const member = await this.member(manager, libraryId, userId);
      if (member.status !== 'ACTIVE') throw new BadRequestException("This membership isn't active.");
      const plan = await this.lock(manager, libraryId, planId);
      if (!plan.active) throw new BadRequestException('This plan is closed. Choose another one.');
      const same = member.plan_id === planId;
      if (same && !renewable({ expiresAt: member.plan_expires_at })) {
        throw new ConflictException(
          member.plan_expires_at
            ? `You already have this plan. It can be renewed in its last ${RENEW_WINDOW_DAYS} days.`
            : 'You already have this plan, and it never runs out.',
        );
      }
      const fee = parseFloat(plan.fee);
      if (fee > 0) {
        await this.walletService.debit(manager, {
          libraryId,
          userId,
          amount: fee,
          type: WalletTransactionType.MEMBERSHIP_FEE,
          notes: `${same ? 'Renewed' : 'Joined'} the ${plan.name} plan`,
        });
      }
      const given = await this.give(manager, libraryId, userId, plan, same);
      await this.log(manager, organizationId, libraryId, userId, same ? 'PLAN_RENEWED' : 'PLAN_CHOSEN', planId, {
        memberUserId: userId, fee, expiresAt: given.expiresAt,
      });
      return given;
    });
  }

  /** Staff set a member's plan. Never charges the wallet: that money is the reader's to spend. */
  async assign(organizationId: string, libraryId: string, staffUserId: string, userId: string, planId: string | null): Promise<MemberPlanDto | null> {
    return this.change(organizationId, async (manager) => {
      const member = await this.member(manager, libraryId, userId);
      if (!planId) {
        await manager.query(
          `UPDATE "library_memberships" SET "plan_id" = NULL, "plan_expires_at" = NULL WHERE "library_id" = $1 AND "user_id" = $2`,
          [libraryId, userId],
        );
        await this.log(manager, organizationId, libraryId, staffUserId, 'PLAN_REMOVED', member.plan_id ?? userId, { memberUserId: userId });
        return null;
      }
      const plan = await this.lock(manager, libraryId, planId);
      if (!plan.active) throw new BadRequestException('This plan is closed. Choose another one.');
      const same = member.plan_id === planId;
      if (same && !renewable({ expiresAt: member.plan_expires_at })) {
        throw new ConflictException(`They already have this plan. It can be renewed in its last ${RENEW_WINDOW_DAYS} days.`);
      }
      const given = await this.give(manager, libraryId, userId, plan, same);
      await this.log(manager, organizationId, libraryId, staffUserId, 'PLAN_ASSIGNED', planId, {
        memberUserId: userId, fee: parseFloat(plan.fee), paidFromWallet: false, expiresAt: given.expiresAt,
      });
      return given;
    });
  }

  /** Tells members a week before their plan ends, once for each end date. */
  async sendEndingWarnings(organizationId: string, libraryId: string, now = new Date()): Promise<{ warningsSent: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [library] = await db.query(`SELECT "name", "timezone" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    const timeZone = validTimeZone(library?.timezone);
    if (inQuietHours(now, timeZone)) return { warningsSent: 0 };
    const ending = await db.query(
      `SELECT * FROM (
         SELECT m."user_id", m."plan_expires_at", p."name", p."active",
                'plan-ending:' || m."library_id" || ':' || m."user_id" || ':' || (EXTRACT(EPOCH FROM m."plan_expires_at"))::bigint AS "key"
         FROM "library_memberships" m JOIN "membership_plans" p ON p."plan_id" = m."plan_id"
         WHERE m."library_id" = $1 AND m."status" = 'ACTIVE'
           AND m."plan_expires_at" > $2::timestamptz AND m."plan_expires_at" <= $2::timestamptz + make_interval(days => ${WARN_DAYS})
       ) e WHERE NOT EXISTS (SELECT 1 FROM "notifications" n WHERE n."dedupe_key" = e."key")`,
      [libraryId, now.toISOString()],
    );
    for (const m of ending) {
      await this.notificationsService.createNotification(organizationId, {
        userId: m.user_id,
        libraryId,
        eventType: 'MEMBERSHIP_ENDING',
        title: `Your ${m.name} plan is ending`,
        body:
          `Your ${m.name} plan at ${library.name} ends on ${formatLibraryDate(new Date(m.plan_expires_at), timeZone)}. ` +
          (m.active ? 'Renew it on your library card page to keep borrowing.' : 'It is no longer offered: choose another on your library card page to keep borrowing.'),
        dedupeKey: m.key,
      });
    }
    return { warningsSent: ending.length };
  }

  /** From today, or from the old end when renewing early. Plans end with the library's day. */
  private async give(manager: EntityManager, libraryId: string, userId: string, plan: any, renewing: boolean): Promise<MemberPlanDto> {
    const [[row]] = await manager.query(
      `UPDATE "library_memberships" m SET "plan_id" = $3, "plan_expires_at" = CASE WHEN $4::int IS NULL THEN NULL ELSE (
         (GREATEST(CASE WHEN $5 THEN (m."plan_expires_at" AT TIME ZONE l."timezone")::date END, (NOW() AT TIME ZONE l."timezone")::date)
           + make_interval(months => $4::int) + INTERVAL '1 day' - INTERVAL '1 second') AT TIME ZONE l."timezone") END
       FROM "libraries" l WHERE l."library_id" = m."library_id" AND m."library_id" = $1 AND m."user_id" = $2
       RETURNING m."plan_expires_at"`,
      [libraryId, userId, plan.plan_id, plan.valid_months, renewing],
    );
    return {
      planId: plan.plan_id,
      name: plan.name,
      expiresAt: row.plan_expires_at ? new Date(row.plan_expires_at).toISOString() : null,
      ended: false,
    };
  }

  private async member(manager: EntityManager, libraryId: string, userId: string) {
    const [member] = await manager.query(
      `SELECT * FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2 FOR UPDATE`,
      [libraryId, userId],
    );
    if (!member) throw new NotFoundException('That person is not a member of this library.');
    return member;
  }

  private async lock(manager: EntityManager, libraryId: string, planId: string) {
    const [plan] = await manager.query(`SELECT * FROM "membership_plans" WHERE "library_id" = $1 AND "plan_id" = $2 FOR UPDATE`, [
      libraryId,
      planId,
    ]);
    if (!plan) throw new NotFoundException('That plan is gone.');
    return plan;
  }

  private async change<T>(organizationId: string, run: (manager: EntityManager) => Promise<T>): Promise<T> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    try {
      return await db.transaction(run);
    } catch (err: any) {
      if (err?.code === '23505' && String(err.constraint).includes('membership_plans')) {
        throw new ConflictException('There is already an open plan with that name.');
      }
      throw err;
    }
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, planId: string,
    newValue: Record<string, unknown>,
  ) {
    return this.auditService.log(
      organizationId,
      { libraryId, actorUserId, action, entityType: 'MEMBERSHIP_PLAN', entityId: planId, newValue },
      manager,
    );
  }
}

const renewable = ({ expiresAt }: { expiresAt: string | Date | null }) =>
  !!expiresAt && new Date(expiresAt).getTime() - Date.now() < RENEW_WINDOW_DAYS * 86_400_000;
