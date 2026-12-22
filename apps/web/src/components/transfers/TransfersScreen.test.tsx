import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { OtherBranches } from './OtherBranches';
import { TransfersScreen } from './TransfersScreen';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1', name: 'Branch One' },
  currentRole: 'MEMBER',
  activeLibrary: { role: 'LIBRARIAN' as string },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const transfer = (over: Partial<TransferDto>): TransferDto => ({
  transferId: 't1', direction: 'IN', status: 'REQUESTED', branchId: 'lib-2', branchName: 'Branch Two', bookId: 'b1',
  bookTitle: 'Dune', editionLabel: 'First', barcode: null, reservationId: null, note: null, cancelReason: null,
  createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', ...over,
});

describe('branch transfers', () => {
  beforeEach(() => {
    auth.activeLibrary.role = 'LIBRARIAN';
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('offers each side only the steps that are theirs', async () => {
    vi.spyOn(api.transfers, 'list').mockResolvedValue({
      branches: [{ libraryId: 'lib-2', name: 'Branch Two' }],
      items: [
        transfer({ transferId: 'a', bookTitle: 'Asked' }),
        transfer({ transferId: 'b', bookTitle: 'Coming', status: 'IN_TRANSIT', barcode: 'CP-1' }),
        transfer({ transferId: 'c', bookTitle: 'Wanted', direction: 'OUT' }),
        transfer({ transferId: 'd', bookTitle: 'Going', direction: 'OUT', status: 'IN_TRANSIT', barcode: 'CP-2' }),
      ],
    });
    render(withProviders(<TransfersScreen />));
    await screen.findByText('Asked');
    const buttons = (title: string) =>
      within(screen.getByText(title).closest('tr')!).queryAllByRole('button').map((b) => b.textContent);
    expect(buttons('Asked')).toEqual(['Cancel']);
    expect(buttons('Coming')).toEqual(['Receive']);
    expect(buttons('Wanted')).toEqual(['Send', 'Cancel']);
    expect(buttons('Going')).toEqual(['Take back']);
  });

  it('receives onto a chosen shelf and offers a new label', async () => {
    const coming = transfer({ status: 'IN_TRANSIT', barcode: 'CP-1' });
    vi.spyOn(api.transfers, 'list').mockResolvedValue({ branches: [], items: [coming] });
    vi.spyOn(api.inventory, 'getShelves').mockResolvedValue([{ locationId: 's1', code: 'F1-RA-S1', name: 'Shelf 1' }]);
    const receive = vi
      .spyOn(api.transfers, 'receive')
      .mockRejectedValueOnce(new Error('A copy here already has the barcode CP-1.'))
      .mockResolvedValueOnce({ transfer: coming, barcode: 'CP-9', shelfCode: 'F1-RA-S1', onHold: false });
    render(withProviders(<TransfersScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'Receive' }));
    const save = (await screen.findByRole('button', { name: 'Receive copy' })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Its shelf here'), { target: { value: 's1' } });
    fireEvent.click(save);
    expect((await screen.findByRole('alert')).textContent).toContain('already has the barcode');
    fireEvent.change(screen.getByLabelText('New barcode'), { target: { value: ' CP-9 ' } });
    fireEvent.click(save);
    await waitFor(() => expect(receive).toHaveBeenLastCalledWith('org-1', 'lib-1', 't1', { shelfId: 's1', barcode: 'CP-9' }));
    expect(await screen.findByRole('button', { name: 'Print label' })).toBeTruthy();
  });

  it('shows other branches to staff, and asks nothing for readers', async () => {
    const availability = vi
      .spyOn(api.transfers, 'availability')
      .mockResolvedValue([{ libraryId: 'lib-2', libraryName: 'Branch Two', editionId: 'e1', editionLabel: 'First', available: 2 }]);
    auth.activeLibrary.role = 'READER';
    render(withProviders(<OtherBranches of={{ bookId: 'b1' }} title="Dune" />));
    expect(availability).not.toHaveBeenCalled();
    cleanup();
    auth.activeLibrary.role = 'LIBRARIAN';
    render(withProviders(<OtherBranches of={{ bookId: 'b1' }} title="Dune" />));
    expect(await screen.findByText('Also on the shelf at Branch Two (2)')).toBeTruthy();
  });
});
