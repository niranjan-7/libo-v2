import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FineRulesResponse } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { FineRulesCard } from './FineRulesCard';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { organization: { organizationId: 'org-1' } },
    currentLibrary: { libraryId: 'lib-1' },
  }),
}));

const rules: FineRulesResponse = {
  gracePeriodDays: 0, maxPerLoan: 200, capAtReplacementCost: false,
  formatRates: [{ format: 'DVD', dailyRate: 5 }], formats: ['Paperback'],
  planRates: [{ planId: 'staff', percent: 0 }], plans: [{ planId: 'student', name: 'Student' }, { planId: 'staff', name: 'Staff' }],
};

describe('FineRulesCard', () => {
  beforeEach(() => {
    vi.spyOn(api.circulation, 'getPolicy').mockResolvedValue({ currencyCode: 'INR', dailyOverdueFineRate: 10 } as never);
    vi.spyOn(api.fines, 'getRules').mockResolvedValue(rules);
    vi.spyOn(api.fines, 'getEvents').mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('saves the rules, with an empty limit or rate meaning none', async () => {
    const update = vi.spyOn(api.fines, 'updateRules').mockResolvedValue(rules);
    render(withProviders(<FineRulesCard canEdit />));
    fireEvent.change(await screen.findByLabelText('Grace period (days)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Most a late loan can cost/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Paperback'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('DVD'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Student'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Staff'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Never charge more than the book costs to replace'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Fine Rules' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('org-1', 'lib-1', {
        gracePeriodDays: 2, maxPerLoan: null, capAtReplacementCost: true, formatRates: [{ format: 'Paperback', dailyRate: 0 }],
        planRates: [{ planId: 'student', percent: 50 }],
      }),
    );
  });

  it('plans a "read your fines away" event', async () => {
    const create = vi.spyOn(api.fines, 'createEvent').mockResolvedValue({} as never);
    render(withProviders(<FineRulesCard canEdit />));
    fireEvent.click(await screen.findByRole('button', { name: 'Plan an event' }));
    const fill = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill('Name', 'Summer reading');
    fill('First day', '2099-06-01');
    fill('Last day', '2099-06-30');
    fill(/Off per book returned/, '20');
    fill(/Most per reader/, '100');
    fireEvent.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('org-1', 'lib-1', {
        kind: 'READ_AWAY', name: 'Summer reading', startsOn: '2099-06-01', endsOn: '2099-06-30', amountPerBook: 20, maxPerReader: 100,
      }),
    );
  });
});
