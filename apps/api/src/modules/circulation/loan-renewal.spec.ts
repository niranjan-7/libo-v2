import { LibraryCalendar } from '../opening-hours/library-calendar';
import { DEFAULT_POLICY } from './circulation-policy.service';
import { RenewalFacts, renewalFor } from './loan-renewal';

const NOW = new Date('2026-12-22T06:30:00Z');
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const open = new LibraryCalendar(null, 'Asia/Kolkata');
const renew = (loan: Partial<RenewalFacts> = {}, policy = {}, calendar = open) =>
  renewalFor(
    { dueAt: inDays(2), overdue: false, renewalsUsed: 0, othersWaiting: false, unpaidFines: 0, ...loan },
    { ...DEFAULT_POLICY, ...policy },
    calendar,
    NOW,
  );

describe('renewalFor', () => {
  it('gives a full loan period from today', () => {
    expect(renew()).toEqual({ allowed: true, dueAt: inDays(21).toISOString() });
  });

  it('moves the new date off a closed day', () => {
    const holiday = { name: 'Holiday', startDate: '2027-01-12', endDate: '2027-01-12', yearly: false };
    const calendar = new LibraryCalendar(
      { versions: [{ effectiveFrom: '2026-01-01', weekly: Array(7).fill({ opensAt: '09:00', closesAt: '18:00' }), closures: [holiday] }] },
      'Asia/Kolkata',
    );
    expect(renew({}, {}, calendar).dueAt).toBe(inDays(22).toISOString());
  });

  it.each([
    [{ overdue: true }, {}, 'overdue'],
    [{ renewalsUsed: 2 }, {}, 'used all 2 renewals'],
    [{}, { maxExtensions: 0 }, "doesn't offer renewals"],
    [{ othersWaiting: true }, {}, 'waiting'],
    [{ unpaidFines: 100.5 }, {}, 'unpaid fines over INR 100'],
    [{ unpaidFines: 1 }, { renewalFineLimit: 0 }, 'You have unpaid fines.'],
    [{ dueAt: inDays(21) }, {}, "wouldn't give you more time"],
  ])('refuses %j with %j', (loan, policy, reason) => {
    const result = renew(loan, policy);
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain(reason);
  });

  it('follows the library’s choices', () => {
    expect(renew({ othersWaiting: true }, { blockRenewalWhenWaiting: false }).allowed).toBe(true);
    expect(renew({ unpaidFines: 100 }).allowed).toBe(true); // at the limit, not over it
  });
});
