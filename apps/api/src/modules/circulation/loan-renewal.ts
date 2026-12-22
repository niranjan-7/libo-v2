import { CirculationPolicyDto, LoanRenewalDto } from '@library/contracts';
import { LibraryCalendar } from '../opening-hours/library-calendar';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RenewalFacts {
  dueAt: Date;
  overdue: boolean;
  renewalsUsed: number;
  /** Someone is on the waitlist for this edition. */
  othersWaiting: boolean;
  /** What the borrower owes this library. */
  unpaidFines: number;
}

/**
 * Whether a reader may renew a loan now. A renewal gives a full loan period from
 * today, so one made too early to gain a day is refused rather than wasted.
 */
export function renewalFor(
  loan: RenewalFacts,
  policy: CirculationPolicyDto,
  calendar: LibraryCalendar,
  now: Date,
): LoanRenewalDto {
  const newDue = calendar.nextOpen(new Date(now.getTime() + policy.loanPeriodDays * DAY_MS));
  const refuse = (reason: string): LoanRenewalDto => ({ allowed: false, reason, dueAt: newDue.toISOString() });

  if (loan.overdue) return refuse('This loan is overdue. Please return the book or ask at the desk.');
  if (loan.renewalsUsed >= policy.maxExtensions) {
    return refuse(
      policy.maxExtensions === 0
        ? "This library doesn't offer renewals."
        : `You've used all ${policy.maxExtensions} renewal${policy.maxExtensions === 1 ? '' : 's'} for this loan.`,
    );
  }
  if (loan.othersWaiting && policy.blockRenewalWhenWaiting) return refuse('Another reader is waiting for this book.');
  if (loan.unpaidFines > policy.renewalFineLimit) {
    return refuse(
      policy.renewalFineLimit > 0
        ? `You have unpaid fines over ${policy.currencyCode} ${policy.renewalFineLimit}. Pay them to renew.`
        : 'You have unpaid fines. Pay them to renew.',
    );
  }
  if (calendar.localDate(newDue) <= calendar.localDate(loan.dueAt)) {
    return refuse("Renewing now wouldn't give you more time. Try again closer to the due date.");
  }
  return { allowed: true, dueAt: newDue.toISOString() };
}
