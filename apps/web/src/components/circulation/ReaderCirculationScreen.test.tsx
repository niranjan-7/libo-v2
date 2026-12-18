import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LoanStatus } from '@library/contracts';
import { ReaderCirculationScreen } from './ReaderCirculationScreen';
import { api } from '../../api/client';
import { ApiError, MESSAGES } from '../../api/network';
import { withProviders } from '../../test/queryTestUtils';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1' },
  user: { userId: 'u-1' },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

describe('ReaderCirculationScreen', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("still shows the reader's loans when the wallet can't load, and says what's missing", async () => {
    vi.spyOn(api.circulation, 'getMyCirculation').mockResolvedValue({
      activeLoans: [
        {
          loanId: 'l1',
          bookTitle: 'Dune',
          barcode: 'CP-1',
          dueAt: '2099-01-01T00:00:00.000Z',
          checkedOutAt: '2026-01-01T00:00:00.000Z',
          status: LoanStatus.ACTIVE,
          extensionCount: 0,
        },
      ],
      reservations: [],
      stats: { activeLoansCount: 1, maxActiveLoans: 5, pendingReservationsCount: 0, maxPendingReservations: 3 },
    } as never);
    vi.spyOn(api.wallet, 'getMyWallet').mockRejectedValue(new ApiError(MESSAGES.timeout, 'timeout'));
    vi.spyOn(api.wallet, 'getMyTransactions').mockResolvedValue({ items: [], total: 0, balance: 0 } as never);
    vi.spyOn(api.fines, 'getFines').mockResolvedValue({ items: [], total: 0, totalOutstanding: 0 } as never);

    render(withProviders(<ReaderCirculationScreen onBrowseCatalog={() => {}} />));
    expect((await screen.findAllByText('Dune')).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Couldn't load your wallet balance/)).toBeTruthy();
  });
});
