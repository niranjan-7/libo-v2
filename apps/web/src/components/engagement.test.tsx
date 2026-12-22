/** The screens for reference-only copies, periodicals, notes, donations, shifts, seats, overdue messages and blind dates. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookNoteDto, CopyCondition, DonationDto, PeriodicalDto, ShiftDto, YearReviewDto } from '@library/contracts';
import { api } from '../api/client';
import { blindDatesApi, donationsApi, notesApi, overdueMessageApi, periodicalsApi, referenceApi, seatsApi, shiftsApi } from '../api/engagement';
import { withProviders } from '../test/queryTestUtils';
import { BlindDatesPanel } from './community/BlindDatesPanel';
import { CopyCareScreen } from './copy-care/CopyCareScreen';
import { OverdueMessageDialog } from './desk/OverdueMessageDialog';
import { ShiftsPanel } from './events/ShiftsPanel';
import { BookNotes } from './reading/BookNotes';
import { shareText } from './reading/YearReview';
import { SeatCounter } from './seats/SeatCounter';
import { SeatsCard } from './seats/SeatsCard';
import { SeatsLine } from './seats/SeatsLine';
import { DonationsPanel } from './suggestions/DonationsPanel';

const auth = vi.hoisted(() => ({
  user: { userId: 'me' },
  currentRole: 'MEMBER',
  activeLibrary: { role: 'READER' },
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib', name: 'Main' },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const show = (ui: React.ReactElement) => render(withProviders(ui));
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.activeLibrary = { role: 'READER' };
  window.history.replaceState({}, '', '/');
});

describe('Copy care', () => {
  beforeEach(() => {
    auth.activeLibrary = { role: 'LIBRARIAN' };
    vi.spyOn(api.copyCare, 'getReplacements').mockResolvedValue({ items: [], openCount: 0 } as never);
    vi.spyOn(api.copyCare, 'getAlerts').mockResolvedValue([]);
  });

  it('accepts or dismisses a copy suggested for reading here', async () => {
    const copy = { copyId: 'c1', bookId: 'b1', barcode: 'CP-1', bookTitle: 'Tintin', shelfCode: 'S1', score: 40, reasons: ['SHORT' as const] };
    vi.spyOn(referenceApi, 'list').mockResolvedValue({ rules: { shortPages: 64, quickDays: 3, wornTimes: 2, queueLength: 3, minScore: 40 }, items: [copy] });
    vi.spyOn(periodicalsApi, 'list').mockResolvedValue([]);
    const update = vi.spyOn(api.inventory, 'updateCopies').mockResolvedValue({ updated: 1, unchanged: 0 });
    const dismiss = vi.spyOn(referenceApi, 'dismiss').mockResolvedValue(undefined);
    show(<CopyCareScreen onSelectBook={() => undefined} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Read here only\s*1/ }));
    expect(await screen.findByText('Short, a comic or a magazine')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change the rules' })).toBeNull(); // admins only
    click('Keep CP-1 in the library');
    await waitFor(() => expect(update).toHaveBeenCalledWith('org', 'lib', { copyIds: ['c1'], referenceOnly: true }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Dismiss CP-1' }) as HTMLButtonElement).disabled).toBe(false));
    click('Dismiss CP-1');
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith('org', 'lib', 'c1'));
  });

  it('checks in the next issue, named after its month', async () => {
    const monthly: PeriodicalDto = {
      periodicalId: 'p1', bookId: 'b1', title: 'Frontline', kind: 'MAGAZINE', publisher: '', frequency: 'MONTHLY', nextDueOn: '2027-03-01', libraryOnly: true,
      archiveAfterMonths: 12, shelfId: 's', shelfCode: 'S1', late: true, missing: [], received: 2, lastReceivedAt: null,
    };
    vi.spyOn(referenceApi, 'list').mockResolvedValue({ rules: {} as never, items: [] });
    vi.spyOn(periodicalsApi, 'list').mockResolvedValue([monthly]);
    const checkIn = vi.spyOn(periodicalsApi, 'checkIn').mockResolvedValue({ barcodes: ['CP-9'] });
    show(<CopyCareScreen onSelectBook={() => undefined} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Magazines\s*1/ }));
    expect(await screen.findByText('Late')).toBeTruthy();
    click('Check in an issue of Frontline');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(checkIn).toHaveBeenCalledWith('org', 'lib', 'p1', { issueId: undefined, label: 'March 2027', copies: 1 }));
    expect(await screen.findByText(/Checked in as CP-9/)).toBeTruthy();
  });
});

it('keeps a quote from a book', async () => {
  const note: BookNoteDto = { noteId: 'n1', bookId: 'b1', bookTitle: 'Dune', authorName: null, kind: 'NOTE', body: 'Reread this', page: '', updatedAt: '' };
  vi.spyOn(notesApi, 'ofBook').mockResolvedValue([note]);
  const add = vi.spyOn(notesApi, 'add').mockResolvedValue(note);
  show(<BookNotes bookId="b1" />);
  expect(await screen.findByText('Reread this')).toBeTruthy();
  click('Add a quote or note');
  type(/^Quote/, 'Fear is the mind-killer.');
  type('Page', '8');
  click('Save');
  await waitFor(() => expect(add).toHaveBeenCalledWith('org', 'lib', 'b1', { kind: 'QUOTE', body: 'Fear is the mind-killer.', page: '8' }));
});

it('shares only a few lines of a year', () => {
  const r: YearReviewDto = {
    year: 2026, years: [2026], books: 12, topGenres: [{ name: 'Mystery', books: 7 }], topAuthors: [], longest: null, favourite: { bookId: 'b', title: 'Dune', rating: 5 }, busiestMonth: null,
  };
  expect(shareText(r)).toBe('My 2026 in books: 12 books. Mostly Mystery. Favourite: Dune.');
});

describe('donations', () => {
  const donation: DonationDto = {
    donationId: 'd1', isbn: null, title: 'Emma', author: 'Jane Austen', condition: CopyCondition.GOOD, message: '', showName: true, status: 'OFFERED', staffNote: '', bookId: null,
    createdAt: '2026-12-01T10:00:00Z',
  };
  it('are offered by ISBN alone, with the name hidden unless chosen', async () => {
    vi.spyOn(donationsApi, 'mine').mockResolvedValue([]);
    const offer = vi.spyOn(donationsApi, 'offer').mockResolvedValue(undefined);
    show(<DonationsPanel />);
    type(/^ISBN/, '9780441172719');
    click('Offer this book');
    await waitFor(() => expect(offer).toHaveBeenCalledWith('org', 'lib', expect.objectContaining({ isbn: '9780441172719', title: '', showName: false })));
  });

  it('need a reason to be declined', async () => {
    auth.activeLibrary = { role: 'LIBRARIAN' };
    vi.spyOn(donationsApi, 'all').mockResolvedValue([{ ...donation, donorName: 'Ada', alreadyHere: 2 }]);
    const decide = vi.spyOn(donationsApi, 'decide').mockResolvedValue(undefined);
    show(<DonationsPanel />);
    expect(await screen.findByText('2 here already')).toBeTruthy();
    click('Decline Emma');
    expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(true);
    type(/^Why/, 'We have two');
    click('Decline');
    await waitFor(() => expect(decide).toHaveBeenCalledWith('org', 'lib', 'd1', false, 'We have two'));
  });
});

describe('shifts', () => {
  const shift = (change: Partial<ShiftDto>): ShiftDto => ({
    shiftId: 's1', title: 'Desk', notes: '', startsAt: '2099-01-01T05:00:00Z', endsAt: '2099-01-01T07:00:00Z', places: 2, approved: 0, cancelled: false, mine: null, ...change,
  });
  it('let a reader offer help and show their hours', async () => {
    vi.spyOn(shiftsApi, 'list').mockResolvedValue({ shifts: [shift({})], myHours: { userId: 'me', name: 'Ada', shifts: 2, hours: 4.5, from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' } });
    const ask = vi.spyOn(shiftsApi, 'ask').mockResolvedValue(undefined);
    show(<ShiftsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /^I can help: Desk/ }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith('org', 'lib', 's1'));
    click('My certificate');
    expect(within(screen.getByRole('dialog')).getByText('Ada')).toBeTruthy();
  });

  it('let staff confirm who came, but not themselves', async () => {
    auth.activeLibrary = { role: 'LIBRARIAN' };
    const people = [{ userId: 'me', name: 'Lib' }, { userId: 'u2', name: 'Vol' }].map((p) => ({ ...p, status: 'APPROVED' as const, attended: null }));
    vi.spyOn(shiftsApi, 'list').mockResolvedValue({ shifts: [shift({ startsAt: '2020-01-01T05:00:00Z', people })], myHours: null });
    vi.spyOn(shiftsApi, 'volunteers').mockResolvedValue([]);
    const answer = vi.spyOn(shiftsApi, 'answer').mockResolvedValue(undefined);
    show(<ShiftsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /^Vol came to Desk/ }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith('org', 'lib', 's1', 'u2', { attended: true }));
    expect(screen.queryByRole('button', { name: /^Lib came/ })).toBeNull();
  });
});

describe('seats', () => {
  const room = { roomId: 'r1', name: 'Quiet room', seats: 40, taken: 28 };
  it('are shown to readers and counted by staff', async () => {
    vi.spyOn(seatsApi, 'get').mockResolvedValue({ enabled: true, open: true, rooms: [room] });
    const change = vi.spyOn(seatsApi, 'change').mockResolvedValue({ enabled: true, open: true, rooms: [{ ...room, taken: 29 }] });
    show(<><SeatsLine /><SeatCounter /></>);
    expect(await screen.findByText('Quiet room: 12 of 40 seats free')).toBeTruthy();
    click('Someone sat down in Quiet room');
    await waitFor(() => expect(change).toHaveBeenCalledWith('org', 'lib', 'r1', 1));
    expect(await screen.findByText('Quiet room: 11 of 40 seats free')).toBeTruthy();
  });

  it('are off until a room is added in the settings', async () => {
    vi.spyOn(seatsApi, 'get').mockResolvedValue({ enabled: false, open: true, rooms: [] });
    const save = vi.spyOn(seatsApi, 'save').mockResolvedValue({ enabled: true, open: true, rooms: [] });
    show(<><SeatsLine /><SeatsCard /></>);
    fireEvent.click(await screen.findByLabelText('Count seats'));
    click('Add a room');
    type('Name of room 1', 'Hall');
    click('Save seat count');
    await waitFor(() => expect(save).toHaveBeenCalledWith('org', 'lib', { enabled: true, rooms: [{ roomId: expect.any(String), name: 'Hall', seats: 20 }] }));
    expect(screen.queryByText(/seats free/)).toBeNull();
  });
});

it('sends a message to overdue readers only after a look at who gets it', async () => {
  vi.spyOn(overdueMessageApi, 'preview').mockResolvedValue({ recipients: 12, books: 15, sentToday: false, recent: [] });
  const send = vi.spyOn(overdueMessageApi, 'send').mockResolvedValue({ recipients: 12, books: 15, sentToday: true, recent: [{ sentAt: '', sentByName: '', recipients: 12, message: '' }] });
  show(<OverdueMessageDialog onClose={() => undefined} />);
  await screen.findByLabelText(/^Message/);
  type(/^Message/, 'Bring them back');
  click('Look it over');
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText('12 readers')).toBeTruthy();
  click('Send to 12 readers');
  await waitFor(() => expect(send).toHaveBeenCalledWith('org', 'lib', 'Bring them back'));
});

it('shows readers a blind date without its title, and staff with it', async () => {
  const date = { blindDateId: 'x', number: 7, teaser: 'Very large worms', genre: 'Adventure' };
  vi.spyOn(blindDatesApi, 'list').mockResolvedValue([date]);
  const all = vi.spyOn(blindDatesApi, 'all').mockResolvedValue([{ ...date, barcode: 'CP-1', bookTitle: 'Dune', shown: true }]);
  show(<BlindDatesPanel />);
  expect(await screen.findByText('No. 7')).toBeTruthy();
  expect(all).not.toHaveBeenCalled();
  cleanup();
  auth.activeLibrary = { role: 'LIBRARIAN' };
  show(<BlindDatesPanel />);
  expect(await screen.findByText(/For staff: Dune/)).toBeTruthy();
});
