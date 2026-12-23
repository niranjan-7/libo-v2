import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MembershipPlanDto, MyPlanDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { MemberPlanDialog } from './MemberPlanDialog';
import { MyPlanCard } from './MyPlanCard';
import { PlansCard } from './PlansCard';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { organization: { organizationId: 'org' } }, currentLibrary: { libraryId: 'lib' } }),
}));

const plan = (over: Partial<MembershipPlanDto> = {}): MembershipPlanDto => ({
  planId: 'p1', name: 'Student', maxLoans: 1, maxHolds: 2, loanDays: 7, fee: 40, validMonths: 12, active: true, members: 0, lateFinePercent: 100, ...over,
});
const mine = (over: Partial<MyPlanDto> = {}): MyPlanDto => ({
  current: null, canRenew: false, plans: [plan()], walletBalance: 100, currencyCode: 'INR', ...over,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MyPlanCard', () => {
  it('shows the price and the wallet before anything is paid', async () => {
    vi.spyOn(api.plans, 'mine').mockResolvedValue(mine());
    const choose = vi.spyOn(api.plans, 'choose').mockResolvedValue({ planId: 'p1', name: 'Student', expiresAt: null, ended: false });
    render(withProviders(<MyPlanCard />));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Student' }));
    expect(choose).not.toHaveBeenCalled();
    expect(screen.getByText(/Your wallet has INR 100.00/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pay INR 40.00' }));
    await waitFor(() => expect(choose).toHaveBeenCalledWith('org', 'lib', 'p1'));
  });

  it('says what the plan charges for late books only when that is different', async () => {
    vi.spyOn(api.plans, 'mine').mockResolvedValue(
      mine({ plans: [plan(), plan({ planId: 'p2', name: 'Senior', lateFinePercent: 50 }), plan({ planId: 'p3', name: 'Staff', lateFinePercent: 0 })] }),
    );
    render(withProviders(<MyPlanCard />));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Senior' }));
    expect(screen.getAllByText(/Late fines are 50% of the usual/)).toHaveLength(2);
    expect(screen.getAllByText('No late fines')).toHaveLength(1);
  });

  it('offers renewal when the plan has ended, and says what is blocked', async () => {
    const current = { planId: 'p1', name: 'Student', expiresAt: '2026-01-01T00:00:00Z', ended: true };
    vi.spyOn(api.plans, 'mine').mockResolvedValue(mine({ current, canRenew: true }));
    render(withProviders(<MyPlanCard />));
    expect(await screen.findByRole('button', { name: 'Renew plan' })).toBeTruthy();
    expect(screen.getByText(/You can't borrow or place holds/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose Student' })).toBeNull();
  });
});

describe('staff', () => {
  it('saves an empty length as never running out', async () => {
    vi.spyOn(api.plans, 'list').mockResolvedValue([plan()]);
    const update = vi.spyOn(api.plans, 'update').mockResolvedValue({ planId: 'p1' });
    render(withProviders(<PlansCard />));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Student' }));
    fireEvent.change(document.getElementById('plan-validMonths')!, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('org', 'lib', 'p1', { name: 'Student', maxLoans: 1, maxHolds: 2, loanDays: 7, fee: 40, validMonths: null }),
    );
  });

  it('gives a plan and says the fee is taken at the desk', async () => {
    vi.spyOn(api.plans, 'list').mockResolvedValue([plan(), plan({ planId: 'old', name: 'Old', active: false })]);
    const assign = vi.spyOn(api.plans, 'assign').mockResolvedValue({ plan: null });
    const onSaved = vi.fn();
    render(withProviders(<MemberPlanDialog userId="u1" name="Ada" current={null} onClose={() => undefined} onSaved={onSaved} />));
    const select = (await screen.findByLabelText('Plan')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).not.toContain('Old');
    fireEvent.change(select, { target: { value: 'p1' } });
    expect(screen.getByText(/the wallet is not charged/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(assign).toHaveBeenCalledWith('org', 'lib', 'u1', 'p1');
  });
});
