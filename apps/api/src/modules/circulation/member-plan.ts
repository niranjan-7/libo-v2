import { BadRequestException } from '@nestjs/common';
import { CirculationPolicyDto, MemberPlanDto } from '@library/contracts';
import { formatLibraryDate } from '../../common/library-date';

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<any> };

export interface PlanPolicy extends CirculationPolicyDto {
  plan: MemberPlanDto | null;
}

export interface ReaderPolicy extends PlanPolicy {
  /** A parent's rule for a child's card */
  childrenOnly: boolean;
}

/** The library's rules with the limits of the reader's membership plan, if they have one. */
export async function withMemberPlan(
  db: Queryable,
  policy: CirculationPolicyDto,
  libraryId: string,
  readerUserId: string,
): Promise<PlanPolicy> {
  const [row] = await db.query(
    `SELECT p.*, m."plan_expires_at", COALESCE(m."plan_expires_at" < NOW(), FALSE) AS "ended"
     FROM "library_memberships" m JOIN "membership_plans" p ON p."plan_id" = m."plan_id"
     WHERE m."library_id" = $1 AND m."user_id" = $2`,
    [libraryId, readerUserId],
  );
  if (!row) return { ...policy, plan: null };
  return {
    ...policy,
    maxActiveLoans: row.max_loans,
    maxPendingReservations: row.max_holds,
    loanPeriodDays: row.loan_days,
    plan: {
      planId: row.plan_id,
      name: row.name,
      expiresAt: row.plan_expires_at ? new Date(row.plan_expires_at).toISOString() : null,
      ended: row.ended,
    },
  };
}

/** Loan length by reader, for those whose plan sets it. */
export async function planLoanDays(db: Queryable, libraryId: string, readerUserIds: string[]): Promise<Map<string, number>> {
  const rows = await db.query(
    `SELECT m."user_id", p."loan_days" FROM "library_memberships" m JOIN "membership_plans" p ON p."plan_id" = m."plan_id"
     WHERE m."library_id" = $1 AND m."user_id" = ANY($2::uuid[])`,
    [libraryId, readerUserIds],
  );
  return new Map(rows.map((r: any) => [r.user_id, r.loan_days]));
}

export function planEndedMessage({ plan }: PlanPolicy, timeZone: string): string | null {
  if (!plan?.ended) return null;
  return `The "${plan.name}" membership ended on ${formatLibraryDate(new Date(plan.expiresAt!), timeZone)}. Renew it to borrow or place holds.`;
}

export async function requireCurrentPlan(db: Queryable, policy: PlanPolicy, libraryId: string): Promise<void> {
  if (!policy.plan?.ended) return;
  const [library] = await db.query(`SELECT "timezone" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
  throw new BadRequestException(planEndedMessage(policy, library.timezone));
}
