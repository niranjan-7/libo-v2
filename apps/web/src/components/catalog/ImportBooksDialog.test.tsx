import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImportBooksDialog } from './ImportBooksDialog';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';

describe('ImportBooksDialog', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('looks up ISBNs, lets the missing title be typed, and imports with the chosen shelf', async () => {
    vi.spyOn(api.catalog, 'lookupIsbns').mockResolvedValue([
      { isbn: '9780141187761', found: true, title: 'Animal Farm', authors: ['George Orwell'] },
      { isbn: '9780306406157', found: false, authors: [] },
    ]);
    const importBooks = vi.spyOn(api.catalog, 'importBooks').mockResolvedValue({
      created: 2,
      copiesAdded: 2,
      failed: 0,
      results: [],
    });
    render(withProviders(<ImportBooksDialog isOpen onClose={() => {}} orgId="org-1" libraryId="lib-1" />));

    fireEvent.change(screen.getByLabelText('ISBNs'), { target: { value: '9780141187761\n9780306406157' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));

    expect(await screen.findByDisplayValue('Animal Farm')).toBeTruthy();
    expect(screen.getByText(/Not found on Open Library/)).toBeTruthy();
    const importButton = screen.getByRole('button', { name: /Import 2 books/ }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(true); // the second row still needs a title

    fireEvent.change(screen.getByLabelText('Title, row 2'), { target: { value: 'Signal Processing' } });
    fireEvent.change(screen.getByPlaceholderText('F1-RA-S1'), { target: { value: 'F1-RB-S2' } });
    expect(importButton.disabled).toBe(false);
    fireEvent.click(importButton);

    await waitFor(() => expect(importBooks).toHaveBeenCalledTimes(1));
    const body = importBooks.mock.calls[0][2];
    expect(body.findCovers).toBe(true);
    expect(body.rows.map((r) => [r.title, r.shelfCode, r.copies])).toEqual([
      ['Animal Farm', 'F1-RB-S2', 1],
      ['Signal Processing', 'F1-RB-S2', 1],
    ]);
    expect(await screen.findByText(/2 new books, 2 copies added/)).toBeTruthy();
  });

  it('lists rows the server could not import', async () => {
    vi.spyOn(api.catalog, 'lookupIsbns').mockResolvedValue([
      { isbn: '9780141187761', found: true, title: 'Animal Farm', authors: [] },
    ]);
    vi.spyOn(api.catalog, 'importBooks').mockResolvedValue({
      created: 0,
      copiesAdded: 0,
      failed: 1,
      results: [{ row: 1, title: 'Animal Farm', status: 'error', barcodes: [], message: 'There is no shelf "X" in this library.' }],
    });
    render(withProviders(<ImportBooksDialog isOpen onClose={() => {}} orgId="org-1" libraryId="lib-1" />));
    fireEvent.change(screen.getByLabelText('ISBNs'), { target: { value: '9780141187761' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 book/ }));

    expect(await screen.findByText(/1 row was not imported/)).toBeTruthy();
    expect(screen.getByText(/Row 1 \(Animal Farm\): There is no shelf "X"/)).toBeTruthy();
  });
});
