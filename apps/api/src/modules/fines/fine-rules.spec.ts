import { NO_FINE_RULES, overdueCharges, StoredFineRules } from './fine-rules';

const days = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const date = `2026-03-${String(i + 1).padStart(2, '0')}`;
    return { localDate: date, fineDate: date };
  });
const from = (effectiveFrom: string, rules: object) => ({ effectiveFrom, rules: { ...NO_FINE_RULES, ...rules } });
const charge = (rules: StoredFineRules['versions'], over: Partial<Parameters<typeof overdueCharges>[0]> = {}) =>
  overdueCharges({
    days: days(6),
    format: 'Paperback',
    planId: null,
    replacementCost: 35,
    normalRate: 10,
    rules: { versions: rules },
    amnesties: [],
    isClosed: () => false,
    charged: { dates: new Set(), total: 0 },
    ...over,
  }).map((c) => [Number(c.fineDate.slice(-2)), c.amount]);

describe('overdueCharges', () => {
  it('charges every open day at the normal rate without rules', () => {
    expect(charge([], { isClosed: (d) => d === '2026-03-02' })).toEqual([[1, 10], [3, 10], [4, 10], [5, 10], [6, 10]]);
  });

  it('counts only open days towards the grace period', () => {
    const rules = [from('2026-01-01', { gracePeriodDays: 2 })];
    expect(charge(rules, { isClosed: (d) => d === '2026-03-02' })).toEqual([[4, 10], [5, 10], [6, 10]]);
  });

  it("doesn't charge days that were free when a grace period is later removed", () => {
    expect(charge([from('2026-01-01', { gracePeriodDays: 5 }), from('2026-03-04', {})])).toEqual([[4, 10], [5, 10], [6, 10]]);
  });

  it('stops at the cap, charging only what is left of it', () => {
    expect(charge([from('2026-01-01', { maxPerLoan: 25 })])).toEqual([[1, 10], [2, 10], [3, 5]]);
    expect(charge([from('2026-01-01', { maxPerLoan: 100, capAtReplacementCost: true })])).toEqual([[1, 10], [2, 10], [3, 10], [4, 5]]);
  });

  it("doesn't go back over earlier days when the cap is raised", () => {
    const charged = { dates: new Set(['2026-03-01', '2026-03-02']), total: 20 };
    const rules = [from('2026-01-01', { maxPerLoan: 20 }), from('2026-03-05', { maxPerLoan: 100 })];
    expect(charge(rules, { charged })).toEqual([[5, 10], [6, 10]]);
  });

  it('uses the rate for the format, which may be nothing', () => {
    const rules = [from('2026-01-01', { formatRates: [{ format: 'DVD', dailyRate: 2.5 }, { format: 'Magazine', dailyRate: 0 }] })];
    expect(charge(rules, { format: 'DVD', days: days(2) })).toEqual([[1, 2.5], [2, 2.5]]);
    expect(charge(rules, { format: 'Magazine' })).toEqual([]);
    expect(charge(rules, { days: days(1) })).toEqual([[1, 10]]);
  });

  it('charges a plan its share of the usual rate, whatever that is, from the day it is set', () => {
    const half = { planRates: [{ planId: 'student', percent: 50 }, { planId: 'staff', percent: 0 }] };
    const rules = [from('2026-01-01', { ...half, formatRates: [{ format: 'DVD', dailyRate: 2.5 }] })];
    expect(charge(rules, { planId: 'student', days: days(1) })).toEqual([[1, 5]]);
    expect(charge(rules, { planId: 'student', format: 'DVD', days: days(1) })).toEqual([[1, 1.25]]);
    expect(charge(rules, { planId: 'staff' })).toEqual([]);
    expect(charge(rules, { planId: 'other', days: days(1) })).toEqual([[1, 10]]);
    // Free days stay free when the plan starts to charge.
    expect(charge([...rules, from('2026-03-05', {})], { planId: 'staff' })).toEqual([[5, 10], [6, 10]]);
  });

  it('reads rules saved before plans had rates', () => {
    const { planRates, ...old } = NO_FINE_RULES;
    expect(planRates).toEqual([]);
    expect(charge([{ effectiveFrom: '2026-01-01', rules: old as typeof NO_FINE_RULES }], { planId: 'p', days: days(1) })).toEqual([[1, 10]]);
  });

  it('leaves out amnesty days', () => {
    expect(charge([], { amnesties: [{ from: '2026-03-02', to: '2026-03-05' }] })).toEqual([[1, 10], [6, 10]]);
  });
});
