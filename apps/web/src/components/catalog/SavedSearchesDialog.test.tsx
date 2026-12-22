import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SavedSearchDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { SavedSearchesDialog } from './SavedSearchesDialog';

const saved: SavedSearchDto = {
  searchId: 's1', keywords: null, author: 'Le Guin', genre: 'Poetry', alertsOn: true, createdAt: '2026-12-01T10:00:00Z',
};

describe('SavedSearchesDialog', () => {
  const list = (items: SavedSearchDto[]) =>
    vi.spyOn(api.savedSearches, 'list').mockResolvedValue({ items, limit: 10, genres: ['Poetry'] });
  const open = (current = { keywords: '', author: '', genre: '' }) =>
    render(withProviders(<SavedSearchesDialog orgId="org-1" libraryId="lib-1" current={current} onClose={() => undefined} />));
  beforeEach(() => void list([saved]));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("starts from the catalog's filters, even a genre no book has", async () => {
    const create = vi.spyOn(api.savedSearches, 'create').mockResolvedValue(saved);
    open({ keywords: 'dune', author: '', genre: 'Thriller' });
    fireEvent.click(await screen.findByRole('button', { name: 'Save search' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith('org-1', 'lib-1', { keywords: 'dune', author: '', genre: 'Thriller' }));
  });

  it('needs something to look for, and turns single alerts off', async () => {
    const setAlerts = vi.spyOn(api.savedSearches, 'setAlerts').mockResolvedValue({ ...saved, alertsOn: false });
    open();
    expect(((await screen.findByRole('button', { name: 'Save search' })) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Alerts for by Le Guin in Poetry'));
    await waitFor(() => expect(setAlerts).toHaveBeenCalledWith('org-1', 'lib-1', 's1', false));
  });

  it('offers no form once the list is full', async () => {
    list(Array.from({ length: 10 }, (_, i) => ({ ...saved, searchId: `s${i}`, author: `Author ${i}` })));
    open();
    expect(await screen.findByText(/the most you can keep/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save search' })).toBeNull();
  });
});
