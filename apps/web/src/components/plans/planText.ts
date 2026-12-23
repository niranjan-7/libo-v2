import { MemberPlanDto, MembershipPlanDto, SavePlanRequest } from '@library/contracts';
import { formatDate } from '../../lib/dates';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "5 books for 21 days, 3 holds" */
export const limitsText = (p: Pick<SavePlanRequest, 'maxLoans' | 'maxHolds' | 'loanDays'>) =>
  `${count(p.maxLoans, 'book')} at a time for ${count(p.loanDays, 'day')}, ${count(p.maxHolds, 'hold')}`;

/** "Late fines are 50% of the usual"; nothing for a plan that charges the usual ones */
export const finesText = ({ lateFinePercent }: Pick<MembershipPlanDto, 'lateFinePercent'>) =>
  lateFinePercent === 100 ? null : lateFinePercent === 0 ? 'No late fines' : `Late fines are ${lateFinePercent}% of the usual`;

export const priceText = (p: Pick<SavePlanRequest, 'fee' | 'validMonths'>, currency: string) =>
  `${p.fee > 0 ? `${currency} ${p.fee.toFixed(2)}` : 'Free'}${p.validMonths ? ` for ${count(p.validMonths, 'month')}` : ', never runs out'}`;

export const planEndText = (p: MemberPlanDto) =>
  !p.expiresAt ? 'never runs out' : `${p.ended ? 'ended' : 'until'} ${formatDate(p.expiresAt)}`;
