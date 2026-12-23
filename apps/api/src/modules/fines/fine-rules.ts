import { FineRulesDto } from '@library/contracts';

interface Queryable {
  query(sql: string, params?: any[]): Promise<any>;
}

export const NO_FINE_RULES: FineRulesDto = {
  gracePeriodDays: 0,
  maxPerLoan: null,
  capAtReplacementCost: false,
  formatRates: [],
  planRates: [],
};

/** The branch's own daily rate, from its lending rules */
export async function loadNormalRate(db: Queryable, libraryId: string): Promise<{ dailyRate: number; currencyCode: string }> {
  const [row] = await db.query(
    `SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = 'circulation_policy'`,
    [libraryId],
  );
  const value = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value;
  return { dailyRate: Number(value?.dailyOverdueFineRate ?? 10), currencyCode: String(value?.currencyCode ?? 'INR') };
}

/** The `fine_rules` library setting, oldest version first. */
export interface StoredFineRules {
  versions: { effectiveFrom: string; rules: FineRulesDto }[];
}

export async function loadFineRules(db: Queryable, libraryId: string): Promise<StoredFineRules> {
  const [row] = await db.query(
    `SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = 'fine_rules'`,
    [libraryId],
  );
  return row?.value ?? { versions: [] };
}

/**
 * The rules in force on a library-local day. Each overdue day is charged under its own
 * day's rules, so changing them never adds fines for days that used to be free.
 */
export function rulesOn(stored: StoredFineRules, date: string): FineRulesDto {
  let rules = NO_FINE_RULES;
  for (const version of stored.versions) {
    if (version.effectiveFrom <= date) rules = version.rules;
  }
  return { ...NO_FINE_RULES, ...rules }; // older versions lack what was added since
}

/** What one late day costs, before any cap: the format's rate or the normal one, less what the plan takes off. */
export function dailyFine(rules: FineRulesDto, loan: { format: string | null; planId: string | null }, normalRate: number): number {
  const usual = rules.formatRates.find((r) => r.format === loan.format)?.dailyRate ?? normalRate;
  return Math.round(usual * planPercent(rules, loan.planId)) / 100;
}

export const planPercent = (rules: FineRulesDto, planId: string | null): number =>
  rules.planRates.find((r) => r.planId === planId)?.percent ?? 100;

export interface AmnestyPeriod {
  from: string;
  to: string;
}

/** An amnesty that was cancelled still covers the days up to when it was. */
export async function loadAmnesties(db: Queryable, libraryId: string): Promise<AmnestyPeriod[]> {
  return db.query(
    `SELECT "starts_on"::text AS "from", LEAST("ends_on", "cancelled_on")::text AS "to"
     FROM "fine_events" WHERE "library_id" = $1 AND "kind" = 'AMNESTY'`,
    [libraryId],
  );
}

export interface OverdueDay {
  /** The library-local day, for the rules, holidays and amnesties */
  localDate: string;
  /** The day the fine is recorded under */
  fineDate: string;
}

/** The late fines still to be charged for one loan, in day order. */
export function overdueCharges(input: {
  days: OverdueDay[];
  format: string;
  /** The plan it was borrowed under */
  planId: string | null;
  replacementCost: number;
  normalRate: number;
  rules: StoredFineRules;
  amnesties: AmnestyPeriod[];
  isClosed: (localDate: string) => boolean;
  /** Late fines this loan already has, whatever became of them */
  charged: { dates: Set<string>; total: number };
}): { fineDate: string; amount: number }[] {
  const charges: { fineDate: string; amount: number }[] = [];
  let total = input.charged.total;
  let openDaysLate = 0;
  for (const { localDate, fineDate } of input.days) {
    if (input.isClosed(localDate)) continue; // it couldn't be returned that day
    openDaysLate++;
    const rules = rulesOn(input.rules, localDate);
    if (openDaysLate <= rules.gracePeriodDays) continue;
    if (input.amnesties.some((a) => a.from <= localDate && localDate <= a.to)) continue;
    if (input.charged.dates.has(fineDate)) continue;

    const rate = dailyFine(rules, input, input.normalRate);
    const cap = Math.min(rules.maxPerLoan ?? Infinity, rules.capAtReplacementCost ? input.replacementCost : Infinity);
    const amount = Math.round(Math.min(rate, cap - total) * 100) / 100;
    if (amount <= 0) continue;
    charges.push({ fineDate, amount });
    total += amount;
  }
  return charges;
}
