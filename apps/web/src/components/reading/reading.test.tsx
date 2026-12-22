import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LoanDto, ReadingYearDto, ReservationStatus, WishlistItemDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { queueText, waitText } from '../circulation/holdWait';
import { dueText, HomeScreen } from '../home/HomeScreen';
import { ReadingScreen } from './ReadingScreen';
import { WishlistButton } from './WishlistButton';
import { WishlistScreen } from './WishlistScreen';

const auth = vi.hoisted(() => ({
  user: { userId: 'u-1', displayName: 'Asha Rao' },
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1', name: 'Branch One' },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const item = (over: Partial<WishlistItemDto>): WishlistItemDto => ({
  bookId: 'b1',
  title: 'Dune',
  authorName: 'Frank Herbert',
  categoryName: 'Science Fiction',
  addedAt: '2026-12-01T00:00:00.000Z',
  availableCopies: 1,
  totalCopies: 1,
  holdEditionId: 'e1',
  mine: null,
  ...over,
});
const year = (over: Partial<ReadingYearDto> = {}): ReadingYearDto => ({
  year: 2026,
  currentYear: 2026,
  years: [2026],
  keepHistory: true,
  goal: null,
  booksFinished: 0,
  genres: [],
  items: [],
  ...over,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('wording', () => {
  it('keeps waits vague', () => {
    expect([1, 5, 12, 20, 90].map(waitText)).toEqual([
      'about a day',
      'about 5 days',
      'about 2 weeks',
      'about 3 weeks',
      'about 3 months',
    ]);
    expect(queueText({ queuePosition: 3, estimatedWaitDays: 14 })).toBe("You're #3 · about 2 weeks");
    expect(queueText({ queuePosition: 3, estimatedWaitDays: null })).toBe("You're #3");
    expect(queueText({})).toBeNull();
  });

  it('counts due dates in library days', () => {
    const now = new Date('2026-12-22T17:00:00Z'); // 22:30 in India
    expect(dueText('2026-12-22T18:00:00Z', now).text).toBe('Due today');
    expect(dueText('2026-12-22T19:00:00Z', now).text).toBe('Due tomorrow'); // 00:30 on the 23rd
    expect(dueText('2026-12-27T17:00:00Z', now).text).toBe('Due in 5 days');
    expect(dueText('2026-12-20T17:00:00Z', now)).toEqual({ text: 'Overdue since 20 Dec 2026', tone: 'bad' });
  });
});

describe('want to read', () => {
  it('adds a book, then offers to take it off', async () => {
    const list = vi.spyOn(api.wishlist, 'list').mockResolvedValueOnce([]).mockResolvedValue([item({})]);
    const add = vi.spyOn(api.wishlist, 'add').mockResolvedValue(undefined);
    render(withProviders(<WishlistButton bookId="b1" title="Dune" />));
    const button = await screen.findByRole('button', { name: 'Want to read' });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'On your want-to-read list', pressed: true })).toBeTruthy();
    expect(add).toHaveBeenCalledWith('org-1', 'lib-1', 'b1');
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('offers a hold only on books the reader has nothing going on with', async () => {
    vi.spyOn(api.wishlist, 'list').mockResolvedValue([
      item({}),
      item({ bookId: 'b2', title: 'Emma', mine: 'ON_HOLD' }),
      item({ bookId: 'b3', title: 'Ulysses', holdEditionId: null, availableCopies: 0, totalCopies: 0 }),
    ]);
    const hold = vi
      .spyOn(api.circulation, 'createReservation')
      .mockResolvedValue({ status: ReservationStatus.ALLOCATED } as never);
    render(withProviders(<WishlistScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'Place hold on Dune' }));
    await waitFor(() => expect(hold).toHaveBeenCalledWith('org-1', 'lib-1', { editionId: 'e1' }));
    expect(screen.queryByRole('button', { name: /Place hold on (Emma|Ulysses)/ })).toBeNull();
    expect(screen.getByText('No copies at this library')).toBeTruthy();
  });
});

describe('ReadingScreen', () => {
  it('sets a goal', async () => {
    vi.spyOn(api.reading, 'getYear').mockResolvedValue(year());
    const setGoal = vi.spyOn(api.reading, 'setGoal').mockResolvedValue(year({ goal: { target: 20, finished: 3 } }));
    render(withProviders(<ReadingScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'Set a goal' }));
    const input = screen.getByLabelText('Books to read this year');
    fireEvent.change(input, { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Save goal' })).toHaveProperty('disabled', true);
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() => expect(setGoal).toHaveBeenCalledWith('org-1', 'lib-1', 20));
  });

  it('clears the history only after asking', async () => {
    vi.spyOn(api.reading, 'getYear').mockResolvedValue(year());
    const clear = vi.spyOn(api.reading, 'clearHistory').mockResolvedValue(year());
    render(withProviders(<ReadingScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear my history' }));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(clear).toHaveBeenCalled());
  });

  it('shows only the switch while history is off', async () => {
    vi.spyOn(api.reading, 'getYear').mockResolvedValue(year({ keepHistory: false }));
    render(withProviders(<ReadingScreen />));
    expect(await screen.findByLabelText('Keep my reading history')).toHaveProperty('checked', false);
    expect(screen.queryByText(/Reading goal/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download history' })).toBeNull();
  });
});

describe('HomeScreen', () => {
  it('shows what needs doing, each linking to where it is handled, even if one section fails', async () => {
    vi.spyOn(api.openingHours, 'get').mockRejectedValue(new Error('down'));
    vi.spyOn(api.catalog, 'search').mockRejectedValue(new Error('No catalog today'));
    vi.spyOn(api.wishlist, 'list').mockResolvedValue([item({}), item({ bookId: 'b2', title: 'Emma', availableCopies: 0 })]);
    vi.spyOn(api.circulation, 'getMyCirculation').mockResolvedValue({
      activeLoans: [
        { loanId: 'l1', bookTitle: 'Beloved', dueAt: new Date(Date.now() - 86_400_000).toISOString() } as LoanDto,
        { loanId: 'l2', bookTitle: 'Not due yet', dueAt: '2099-01-01T00:00:00.000Z' } as LoanDto,
      ],
      reservations: [
        {
          reservationId: 'r1',
          bookTitle: 'Circe',
          status: ReservationStatus.READY_FOR_PICKUP,
          pickupLocationName: 'Hold Shelf 2',
          pickupDeadlineAt: '2099-01-01T06:30:00.000Z',
        },
      ],
      stats: {},
    } as never);
    render(withProviders(<HomeScreen />));

    expect(screen.getByRole('heading', { name: 'Hello, Asha' })).toBeTruthy();
    expect((await screen.findByRole('link', { name: /Beloved.*Overdue since/ })).getAttribute('href')).toBe('/l/lib-1/my-loans');
    expect(screen.getByRole('link', { name: /Circe.*Hold Shelf 2, by 1 Jan 2099/ })).toBeTruthy();
    expect(screen.queryByText('Not due yet')).toBeNull();
    expect((await screen.findByRole('link', { name: /Dune.*1 on the shelf/ })).getAttribute('href')).toBe('/l/lib-1/catalog/b1');
    expect(screen.queryByText('Emma')).toBeNull();
    expect(await screen.findByText('No catalog today')).toBeTruthy();
  });
});
