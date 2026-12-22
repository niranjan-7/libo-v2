import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BookCopyDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { CopyBatchDialog } from './CopyBatchDialog';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { organization: { organizationId: 'o' } }, currentLibrary: { libraryId: 'l' } }),
}));
const copies = [{ copyId: 'c1' }, { copyId: 'c2' }] as BookCopyDto[];

describe('CopyBatchDialog', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('moves copies to the chosen shelf', async () => {
    vi.spyOn(api.inventory, 'getShelves').mockResolvedValue([{ locationId: 's1', code: 'F1-RA-S1', name: 'Shelf 1' }]);
    const update = vi.spyOn(api.inventory, 'updateCopies').mockResolvedValue({ updated: 2, unchanged: 0 });
    const onDone = vi.fn();
    render(withProviders(<CopyBatchDialog isOpen copies={copies} onClose={() => {}} onDone={onDone} />));
    fireEvent.change(screen.getByLabelText('What to change'), { target: { value: 'shelf' } });
    expect(screen.getByRole('button', { name: 'Change 2 copies' })).toHaveProperty('disabled', true);
    await screen.findByText('F1-RA-S1 · Shelf 1');
    fireEvent.change(screen.getByLabelText('New home shelf'), { target: { value: 's1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change 2 copies' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith('o', 'l', { copyIds: ['c1', 'c2'], homeLocationId: 's1', reason: undefined });
    expect(await screen.findByText('2 copies updated.')).toBeTruthy();
  });

  it('stays open and says which copies stopped the change', async () => {
    vi.spyOn(api.inventory, 'updateCopies').mockRejectedValue(new Error('Nothing was changed. On loan or on hold: CP-1.'));
    const onDone = vi.fn();
    render(withProviders(<CopyBatchDialog isOpen copies={copies} onClose={() => {}} onDone={onDone} />));
    fireEvent.click(screen.getByRole('button', { name: 'Change 2 copies' }));
    expect((await screen.findByRole('alert')).textContent).toContain('CP-1');
    expect(onDone).not.toHaveBeenCalled();
  });
});
