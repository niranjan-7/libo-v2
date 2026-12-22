import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { CopyStatus, QuickFindResponse } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { QuickFind } from './QuickFind';

const found: QuickFindResponse = {
  copies: [{ copyId: 'c1', bookId: 'b1', barcode: 'CP-00121', bookTitle: 'Dune', status: CopyStatus.ON_HOLD }],
  readers: [{ userId: 'u1', name: 'Asha Rao', email: 'asha@example.test', cardNumber: 'ABCDE-12345', role: 'READER' }],
  books: [{ bookId: 'b1', title: 'Dune', authorName: 'Frank Herbert', isbn: null }],
};
const Where = () => {
  const { pathname, search, state } = useLocation();
  return <div data-testid="where">{pathname + search + JSON.stringify(state)}</div>;
};
const where = () => screen.getByTestId('where').textContent;
const open = (onClose = vi.fn()) => {
  render(
    withProviders(
      <>
        <QuickFind orgId="o" libraryId="lib-1" onClose={onClose} />
        <Where />
      </>,
    ),
  );
  return { box: screen.getByRole('combobox'), onClose };
};

describe('QuickFind', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('moves through the results with the arrows and keeps the card number out of the address', async () => {
    vi.spyOn(api, 'quickFind').mockResolvedValue(found);
    const { box, onClose } = open();
    fireEvent.change(box, { target: { value: 'du' } });
    expect((await screen.findAllByRole('option')).map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(where()).toBe('/l/lib-1/circulation{"cardNumber":"ABCDE-12345"}');
    expect(onClose).toHaveBeenCalled();
  });

  it('opens the match when a scanner presses Enter before the results are in', async () => {
    const find = vi.spyOn(api, 'quickFind').mockResolvedValue(found);
    const { box } = open();
    fireEvent.change(box, { target: { value: 'CP-00121' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(where()).toBe('/l/lib-1/inventory{"barcode":"CP-00121"}'));
    expect(find).toHaveBeenCalledWith('o', 'lib-1', 'CP-00121');
  });

  it('says when nothing matches or the search fails', async () => {
    const find = vi.spyOn(api, 'quickFind').mockResolvedValue({ copies: [], readers: [], books: [] });
    const { box } = open();
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(await screen.findByText('Nothing found for "zzz".')).toBeTruthy();
    find.mockRejectedValue(new Error('Server is down'));
    fireEvent.change(box, { target: { value: 'yyy' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Server is down');
  });
});
