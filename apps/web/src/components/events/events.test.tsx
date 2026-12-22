import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryEventDto } from '@library/contracts';
import { eventsApi } from '../../api/community';
import { withProviders } from '../../test/queryTestUtils';
import { EventsScreen } from './EventsScreen';
import { collapseSeries, placesText, toForm } from './eventText';

const auth = vi.hoisted(() => ({
  currentRole: 'MEMBER',
  activeLibrary: { role: 'READER' },
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib' },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const event = (change: Partial<LibraryEventDto> = {}): LibraryEventDto => ({
  eventId: 'e1', seriesId: null, kind: 'AUTHOR_TALK', title: 'A talk', description: '', place: 'Hall', startsAt: '2099-03-12T11:30:00.000Z',
  endsAt: '2099-03-12T13:00:00.000Z', capacity: 2, audience: null, cancelled: false, going: 0, waiting: 0, book: null, mine: [], ...change,
});
const me = { userId: 'me', name: 'Ada' };
const child = { userId: 'kid', name: 'Mia' };
const show = (events: LibraryEventDto[], people = [me]) => {
  vi.spyOn(eventsApi, 'coming').mockResolvedValue({ events, people });
  render(withProviders(<EventsScreen />));
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.activeLibrary = { role: 'READER' };
});

describe('event text', () => {
  it('says how much room there is', () => {
    expect(placesText(event())).toBe('2 of 2 places free');
    expect(placesText(event({ going: 2 }))).toBe('Full');
    expect(placesText(event({ going: 2, waiting: 3 }))).toBe('Full, 3 waiting');
    expect(placesText(event({ capacity: null, going: 4 }))).toBe('4 going');
  });

  it('fills the form in the library’s time', () => {
    expect(toForm(event())).toMatchObject({ date: '2099-03-12', startTime: '17:00', endTime: '18:30', bookId: null });
  });

  it('shows one session of a series, and those someone is on', () => {
    const series = ['a', 'b', 'c', 'd'].map((eventId) =>
      event({ eventId, seriesId: 's', mine: eventId === 'c' ? [{ ...me, status: 'GOING', waitingPosition: null }] : [] }));
    expect(collapseSeries(series, new Set()).map((r) => [r.event.eventId, r.hidden])).toEqual([['a', 2], ['c', 0]]);
    expect(collapseSeries(series, new Set(['s']))).toHaveLength(4);
  });
});

describe('EventsScreen', () => {
  it('signs a reader up in one click, or puts them in line', async () => {
    const signUp = vi.spyOn(eventsApi, 'signUp').mockResolvedValue({ going: 0, waiting: 1 });
    show([event({ going: 2 })]);
    fireEvent.click(await screen.findByRole('button', { name: /^Join the waitlist: A talk/ }));
    await waitFor(() => expect(signUp).toHaveBeenCalledWith('org', 'lib', 'e1', { userId: 'me', laterToo: false }));
    expect(await screen.findByText(/We'll tell you if a place comes free/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Edit|Add an event|Who is coming/ })).toBeNull();
  });

  it('asks a parent who is coming, and for a series how often', async () => {
    const signUp = vi.spyOn(eventsApi, 'signUp').mockResolvedValue({ going: 3, waiting: 0 });
    show([event({ seriesId: 's', mine: [{ ...me, status: 'GOING', waitingPosition: null }] })], [me, child]);
    fireEvent.click(await screen.findByRole('button', { name: /^Sign up: A talk/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(within(dialog.getByLabelText(/Who is coming/)).getAllByRole('option').map((o) => o.textContent)).toEqual(['Mia']); // the parent is on it
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Sign up' }));
    await waitFor(() => expect(signUp).toHaveBeenCalledWith('org', 'lib', 'e1', { userId: 'kid', laterToo: true }));
  });

  it('lets staff plan a repeating event', async () => {
    auth.activeLibrary = { role: 'LIBRARIAN' };
    const create = vi.spyOn(eventsApi, 'create').mockResolvedValue({ sessions: 5 });
    show([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add an event' }));
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(/^Kind/, 'BOOK_CLUB');
    type(/^Name/, 'Monday readers');
    type(/^Date/, '2099-01-05');
    type(/^Starts/, '18:00');
    type(/^Ends/, '19:00');
    type(/^Place \*|^Place$/, 'Hall');
    type(/^Repeats/, 'WEEKLY');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('org', 'lib', expect.objectContaining({ kind: 'BOOK_CLUB', title: 'Monday readers', repeat: 'WEEKLY', sessions: 6, capacity: null })),
    );
    expect(await screen.findByText(/5 sessions planned. 1 on days the library is closed was left out/)).toBeTruthy();
  });
});
