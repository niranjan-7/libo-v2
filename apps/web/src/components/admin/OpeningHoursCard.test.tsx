import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpeningHoursDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { OpeningHoursCard } from './OpeningHoursCard';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { organization: { organizationId: 'org-1' } },
    currentLibrary: { libraryId: 'lib-1' },
  }),
}));

const unset: OpeningHoursDto = { configured: false, timezone: 'Asia/Kolkata', weekly: [], closures: [], nextDays: [] };
const nine = { opensAt: '09:00', closesAt: '18:00' };

describe('OpeningHoursCard', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('suggests hours when none are set, and saves them with a closure', async () => {
    vi.spyOn(api.openingHours, 'get').mockResolvedValue(unset);
    const update = vi
      .spyOn(api.openingHours, 'update')
      .mockImplementation(async (_org, _lib, body) => ({ ...unset, ...body, configured: true, movedLoans: 2 }));
    render(withProviders(<OpeningHoursCard canEdit />));

    expect(await screen.findByText(/No hours are set yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Saturday closes at'), { target: { value: '13:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add closure' }));
    fireEvent.change(screen.getByLabelText('Closure name'), { target: { value: 'Republic Day' } });
    fireEvent.change(screen.getByLabelText('First day closed'), { target: { value: '2027-01-26' } });
    fireEvent.click(screen.getByLabelText('Same dates every year'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Opening Hours' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('org-1', 'lib-1', {
        weekly: [null, nine, nine, nine, nine, nine, { opensAt: '09:00', closesAt: '13:00' }],
        closures: [{ name: 'Republic Day', startDate: '2027-01-26', endDate: '2027-01-26', yearly: true }],
      }),
    );
    expect(await screen.findByText(/2 due dates moved to the next open day/)).toBeTruthy();
  });

  it('is read-only without permission to edit', async () => {
    vi.spyOn(api.openingHours, 'get').mockResolvedValue(unset);
    render(withProviders(<OpeningHoursCard canEdit={false} />));
    await screen.findByText('Every week');
    expect(screen.queryByRole('button', { name: 'Save Opening Hours' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add closure' })).toBeNull();
  });
});
