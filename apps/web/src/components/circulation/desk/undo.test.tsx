import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FineDto, FineStatus, OrgRole } from '@library/contracts';
import { api } from '../../../api/client';
import { withProviders } from '../../../test/queryTestUtils';
import { FinesTab } from './FinesTab';
import { WaiveFineDialog } from './FineDialogs';
import { ReturnDialog } from './ReturnDialog';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'o' } },
  currentLibrary: { libraryId: 'l' },
  currentRole: 'OWNER' as string | null,
}));
vi.mock('../../../context/AuthContext', () => ({ useAuth: () => auth }));

const fine = (fineId: string, status = FineStatus.UNPAID, outstandingAmount = 10) =>
  ({
    fineId,
    status,
    amount: 10,
    outstandingAmount,
    readerUserId: 'u1',
    readerName: 'Asha',
    fineType: 'DAMAGE_FEE',
    createdAt: '2026-01-01T00:00:00Z',
  }) as unknown as FineDto;

describe('undo and batch waivers', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    auth.currentRole = OrgRole.OWNER;
  });

  it('offers Undo after a return, and says why if it is refused', async () => {
    vi.spyOn(api.circulation, 'returnCopy').mockResolvedValue({
      copyStatus: 'AVAILABLE',
      loan: { loanId: 'loan-1', bookTitle: 'Dune' },
    } as never);
    const undo = vi.spyOn(api.circulation, 'undoReturn').mockRejectedValue(new Error("It's too late to undo this."));
    render(withProviders(<ReturnDialog isOpen barcode="CP-1" onClose={() => {}} />));
    fireEvent.submit(document.querySelector('form')!);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("It's too late to undo this.")).toBeTruthy();
    expect(undo).toHaveBeenCalledWith('o', 'l', 'loan-1');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('picks only fines still owed, and only for those who may waive', async () => {
    vi.spyOn(api.fines, 'getFines').mockResolvedValue({
      items: [fine('f1'), fine('f2'), fine('f3', FineStatus.PAID, 0)],
      total: 3,
      totalOutstanding: 20,
    } as never);
    const onWaive = vi.fn();
    const { unmount } = render(withProviders(<FinesTab currency="INR" onAssess={() => {}} onWaive={onWaive} />));
    fireEvent.click(await screen.findByLabelText('Select all unpaid fines shown'));
    fireEvent.click(screen.getByRole('button', { name: 'Waive 2 selected' }));
    expect(onWaive.mock.calls[0][0].map((f: FineDto) => f.fineId)).toEqual(['f1', 'f2']);
    unmount();

    auth.currentRole = OrgRole.MEMBER;
    render(withProviders(<FinesTab currency="INR" onAssess={() => {}} onWaive={onWaive} />));
    expect((await screen.findAllByText('Asha')).length).toBe(3);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('waives several at once and can take them all back', async () => {
    const waive = vi.spyOn(api.fines, 'waiveFines').mockResolvedValue({ waived: 2, totalWaived: 20 });
    const undo = vi.spyOn(api.fines, 'undoWaive').mockResolvedValue({ undone: true });
    const fines = [fine('f1'), fine('f2')];
    render(withProviders(<WaiveFineDialog fines={fines} currency="INR" onClose={() => {}} />));
    expect(screen.getByText('INR 20.00')).toBeTruthy();
    fireEvent.change(document.querySelector('textarea, input')!, { target: { value: 'Flood week' } });
    fireEvent.submit(document.querySelector('form')!);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(undo).toHaveBeenCalledWith('o', 'l', ['f1', 'f2']));
    expect(waive).toHaveBeenCalledWith('o', 'l', { fineIds: ['f1', 'f2'], reason: 'Flood week' });
  });

  it('asks before charging for a book that came back worse', async () => {
    vi.spyOn(api.circulation, 'returnCopy').mockResolvedValue({
      copyStatus: 'AVAILABLE',
      loan: { loanId: 'loan-1', bookTitle: 'Dune' },
      damageFee: 100,
    } as never);
    const charge = vi.spyOn(api.fines, 'chargeDamageFee').mockResolvedValue(fine('f1'));
    const onClose = vi.fn();
    render(withProviders(<ReturnDialog isOpen barcode="CP-1" onClose={onClose} />));
    fireEvent.submit(document.querySelector('form')!);
    const button = await screen.findByRole('button', { name: 'Charge INR 100.00' });
    expect(charge).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(charge).toHaveBeenCalledWith('o', 'l', 'loan-1');
  });
});
