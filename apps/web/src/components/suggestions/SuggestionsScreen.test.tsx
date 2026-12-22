import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PurchaseSuggestionDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { SuggestionsScreen } from './SuggestionsScreen';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1' },
  currentRole: 'MEMBER',
  activeLibrary: { role: 'READER' as string },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const suggestion: PurchaseSuggestionDto = {
  suggestionId: 's1', title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719', reason: null, status: 'OPEN', votes: 2,
  voted: false, suggestedByName: null, decisionNote: null, bookId: null, createdAt: '2026-12-01T10:00:00Z', decidedAt: null,
};

describe('SuggestionsScreen', () => {
  const list = (over: Partial<PurchaseSuggestionDto> = {}) =>
    vi.spyOn(api.suggestions, 'list').mockResolvedValue([{ ...suggestion, ...over }]);
  const open = () => render(withProviders(<SuggestionsScreen />));
  beforeEach(() => {
    auth.activeLibrary.role = 'READER';
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lets a reader vote and suggest, but not decide', async () => {
    list();
    const vote = vi.spyOn(api.suggestions, 'vote').mockResolvedValue({ ...suggestion, voted: true });
    const create = vi.spyOn(api.suggestions, 'create').mockResolvedValue({ suggestion, alreadySuggested: true });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Vote for Dune, 2 votes' }));
    await waitFor(() => expect(vote).toHaveBeenCalledWith('org-1', 'lib-1', 's1'));
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();

    const send = screen.getByRole('button', { name: 'Suggest book' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('ISBN'), { target: { value: '9780441172719' } });
    fireEvent.click(send);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(await screen.findByText(/already suggested, so we added your vote/)).toBeTruthy();
  });

  it('adds an ordered book from its ISBN, linked to the suggestion', async () => {
    auth.activeLibrary.role = 'LIBRARIAN';
    list({ status: 'ORDERED' });
    vi.spyOn(api.catalog, 'lookupIsbns').mockResolvedValue([
      { isbn: '9780441172719', found: true, title: 'Dune (Dune #1)', authors: [], publisher: 'Ace' },
    ]);
    const importBooks = vi
      .spyOn(api.catalog, 'importBooks')
      .mockResolvedValue({ created: 1, copiesAdded: 1, failed: 0, results: [] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: "It's here" }));
    await screen.findByDisplayValue('Dune (Dune #1)');
    const save = screen.getByRole('button', { name: 'Import 1 book (1 copy)' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(importBooks).toHaveBeenCalled());
    expect(importBooks.mock.calls[0][2].rows[0]).toMatchObject({
      suggestionId: 's1', isbn: '9780441172719', authors: ['Frank Herbert'], publisher: 'Ace', copies: 1,
    });
  });
});
