import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LoanStatus } from '@library/contracts';
import { CirculationDeskScreen } from './CirculationDeskScreen';
import { api } from '../../api/client';
import { ApiError, MESSAGES } from '../../api/network';
import { withProviders } from '../../test/queryTestUtils';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1' },
  currentRole: 'OWNER',
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const loan = {
  loanId: 'loan-1',
  bookTitle: 'Dune',
  barcode: 'CP-00121',
  readerUserId: 'reader-123456789',
  dueAt: '2099-01-01T00:00:00.000Z',
  checkedOutAt: '2026-01-01T00:00:00.000Z',
  status: LoanStatus.ACTIVE,
  extensionCount: 0,
  isOverdue: false,
};

describe('CirculationDeskScreen', () => {
  beforeEach(() => {
    vi.spyOn(api.circulation, 'getPolicy').mockResolvedValue({ currencyCode: 'INR' } as never);
    vi.spyOn(api.fines, 'getFines').mockResolvedValue({ items: [], total: 0, totalOutstanding: 0 } as never);
    vi.spyOn(api.fines, 'getWaiverRequests').mockResolvedValue([]);
    vi.spyOn(api.circulation, 'getLoans').mockResolvedValue({ items: [loan], total: 1 } as never);
    vi.spyOn(api.circulation, 'getReservations').mockResolvedValue({ items: [], total: 0 } as never);
    vi.spyOn(api.auditLogs, 'getAuditLogs').mockResolvedValue({ items: [], total: 0 } as never);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the loans list usable when the stats fail, and only the open tab fetches', async () => {
    vi.spyOn(api.circulation, 'getStats').mockRejectedValue(new ApiError(MESSAGES.timeout, 'timeout'));
    render(withProviders(<CirculationDeskScreen />));

    expect(await screen.findByText('Dune')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("Couldn't load").length).toBe(3));
    expect(api.circulation.getReservations).not.toHaveBeenCalled();
    expect(api.auditLogs.getAuditLogs).not.toHaveBeenCalled();
  });

  it('shows placeholders, not zeros, while the stats load', async () => {
    vi.spyOn(api.circulation, 'getStats').mockReturnValue(new Promise(() => {}));
    render(withProviders(<CirculationDeskScreen />));
    expect(screen.getByLabelText('Loading Active Loans')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('lets one failed tab be retried on its own', async () => {
    vi.spyOn(api.circulation, 'getStats').mockResolvedValue({
      activeLoansCount: 1,
      overdueLoansCount: 0,
      readyForPickupCount: 0,
      pendingReservationsCount: 0,
    });
    const getRes = vi
      .spyOn(api.circulation, 'getReservations')
      .mockRejectedValueOnce(new ApiError(MESSAGES.network, 'network'))
      .mockResolvedValue({ items: [], total: 0 } as never);
    render(withProviders(<CirculationDeskScreen />));
    fireEvent.click(await screen.findByText('Hold Waitlist & Ready Copies'));

    expect(await screen.findByText("This section didn't load")).toBeTruthy();
    expect(screen.getByText(MESSAGES.network)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No hold reservations matching filter')).toBeTruthy();
    expect(getRes).toHaveBeenCalledTimes(2);
    // The stats tiles were never disturbed.
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('names the borrower and still offers Return once the sweep marks a loan OVERDUE', async () => {
    vi.spyOn(api.circulation, 'getStats').mockReturnValue(new Promise(() => {}));
    vi.spyOn(api.circulation, 'getLoans').mockResolvedValue({
      items: [
        { ...loan, readerName: 'Aarav Sharma', status: LoanStatus.OVERDUE, isOverdue: true },
        { ...loan, loanId: 'loan-2', bookTitle: 'Emma', barcode: 'CP-00122' },
      ],
      total: 2,
    } as never);
    render(withProviders(<CirculationDeskScreen />));

    expect(await screen.findByText('Aarav Sharma')).toBeTruthy();
    // No profile name: fall back to a short form of the ID.
    expect(screen.getByText('reader-1…')).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Return' })).toHaveLength(2);
  });
});
