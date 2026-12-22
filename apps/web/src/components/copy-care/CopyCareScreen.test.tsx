import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CopyStatus, OrgRole, ReplacementDto, StocktakeDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { CopyCareScreen } from './CopyCareScreen';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1' },
  currentRole: 'LIBRARIAN' as string,
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const replacement = (over: Partial<ReplacementDto>): ReplacementDto => ({
  replacementId: 'r1', copyId: 'c1', barcode: 'CP-1', bookId: 'b1', bookTitle: 'Dune', copyStatus: CopyStatus.AVAILABLE,
  reason: 'WORN', source: 'MANUAL', notes: null, estimatedCost: 500, status: 'REQUESTED', requestedByName: 'Asha',
  newBarcode: null, cancelReason: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', ...over,
});
const stocktake: StocktakeDto = {
  stocktakeId: 's1', shelfId: 'shelf-1', shelfCode: 'F1-RA-S1', status: 'OPEN', startedAt: '2026-12-01T10:00:00Z',
  finishedAt: null, scanned: 1, counts: { FOUND: 1, MISPLACED: 0, WRONG_STATUS: 0, UNKNOWN: 0, MISSING: 2 },
  items: [], truncated: false, markedLost: 0, moved: 0,
};

describe('CopyCareScreen', () => {
  const list = (...items: ReplacementDto[]) =>
    vi.spyOn(api.copyCare, 'getReplacements').mockResolvedValue({ items, openCount: items.length, openCost: 500 });
  beforeEach(() => {
    auth.currentRole = 'LIBRARIAN';
    vi.spyOn(api.circulation, 'getPolicy').mockResolvedValue({ currencyCode: 'INR' } as never);
    vi.spyOn(api.copyCare, 'getAlerts').mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const open = () => render(withProviders(<CopyCareScreen onSelectBook={() => undefined} />));

  it('lets only owners and admins approve a replacement', async () => {
    list(replacement({}));
    open();
    expect(await screen.findByText('Waiting for an owner or admin')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    cleanup();

    auth.currentRole = OrgRole.ADMIN;
    const approve = vi.spyOn(api.copyCare, 'approveReplacement').mockResolvedValue(replacement({ status: 'APPROVED' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('org-1', 'lib-1', 'r1'));
  });

  it("keeps the barcode dialog open with the reason when the new copy can't be added", async () => {
    list(replacement({ status: 'ORDERED' }));
    const receive = vi.spyOn(api.copyCare, 'receiveReplacement').mockRejectedValueOnce(new Error('The barcode CP-9 is already in use.'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Received' }));
    fireEvent.change(screen.getByLabelText("New copy's barcode"), { target: { value: ' CP-9 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add new copy' }));
    expect(await screen.findByText('The barcode CP-9 is already in use.')).toBeTruthy();
    expect(receive).toHaveBeenCalledWith('org-1', 'lib-1', 'r1', 'CP-9');
  });

  it('takes scans one after another, and says which was not saved', async () => {
    list();
    vi.spyOn(api.inventory, 'getShelves').mockResolvedValue([]);
    vi.spyOn(api.copyCare, 'getStocktakes').mockResolvedValue([stocktake]);
    vi.spyOn(api.copyCare, 'getStocktake').mockResolvedValue(stocktake);
    const scan = vi.spyOn(api.copyCare, 'scanCopy').mockImplementation(async (_o, _l, _id, { barcode }) => {
      if (barcode === 'CP-2') throw new Error('Connection lost.');
      return { result: 'FOUND', barcode, copyId: 'c', bookTitle: 'Dune', copyStatus: CopyStatus.AVAILABLE, homeShelf: null, scannedShelf: null };
    });
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Stocktake' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Carry on' }));
    const box = await screen.findByLabelText('Scan each copy on the shelf');
    for (const code of ['CP-1', 'CP-2']) {
      fireEvent.change(box, { target: { value: code } });
      fireEvent.submit(box.closest('form')!);
    }
    expect(scan).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/Not saved: Connection lost. Scan it again/)).toBeTruthy();
    expect(screen.getByLabelText('Latest scans').textContent).toContain('Found');
  });
});
