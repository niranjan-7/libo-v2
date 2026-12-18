import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AlsoBorrowedBookDto } from '@library/contracts';
import { testQueryClient } from '../../test/queryTestUtils';
import { AlsoBorrowed } from './AlsoBorrowed';
import { api } from '../../api/client';

const suggestion = (bookId: string, title: string, availableCopies: number): AlsoBorrowedBookDto => ({
  bookId,
  title,
  authorName: 'Some Author',
  categoryName: 'Mystery',
  availableCopies,
  totalCopies: 2,
});

const renderRow = () =>
  render(
    <QueryClientProvider client={testQueryClient()}>
      <MemoryRouter>
        <AlsoBorrowed orgId="org-1" libraryId="lib-1" bookId="book-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('AlsoBorrowed', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('links each suggestion to its book page and shows whether a copy is in', async () => {
    vi.spyOn(api.catalog, 'getAlsoBorrowed').mockResolvedValue({
      items: [suggestion('b-2', 'The Hound', 1), suggestion('b-3', 'Gone Girl', 0)],
    });
    renderRow();

    expect(await screen.findByRole('heading', { name: 'Readers also borrowed' })).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/l/lib-1/catalog/b-2', '/l/lib-1/catalog/b-3']);
    expect(screen.getByText('1 on the shelf')).toBeTruthy();
    expect(screen.getByText('All copies out')).toBeTruthy();
    expect(api.catalog.getAlsoBorrowed).toHaveBeenCalledWith('org-1', 'lib-1', 'book-1');
  });

  it('shows nothing when there are no suggestions or they fail to load', async () => {
    const spy = vi.spyOn(api.catalog, 'getAlsoBorrowed').mockResolvedValue({ items: [] });
    const { container } = renderRow();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');

    cleanup();
    spy.mockRejectedValue(new Error('down'));
    const second = renderRow();
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(second.container.innerHTML).toBe('');
  });
});
