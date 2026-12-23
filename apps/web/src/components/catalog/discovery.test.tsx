import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookWorkDto, CatalogSearchResponse, ReservationDto } from '@library/contracts';
import { api } from '../../api/client';
import { discoveryApi } from '../../api/discovery';
import { withProviders } from '../../test/queryTestUtils';
import { BranchCopies } from '../transfers/BranchCopies';
import { CatalogScreen } from './CatalogScreen';

const auth = vi.hoisted(() => ({
  currentRole: 'MEMBER',
  activeLibrary: { role: 'READER' },
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib', name: 'Main' },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../reading/WishlistButton', () => ({ WishlistButton: () => null }));
vi.mock('../opening-hours/OpeningHoursLine', () => ({ OpeningHoursLine: () => null }));

const book = (n: number): BookWorkDto => ({
  bookId: `b${n}`, title: `Book ${n}`, status: 'ACTIVE', authors: [], categories: [], totalCopies: 1, availableCopies: 1, averageRating: 4, reviewCount: 0, createdAt: '',
});
const answer = (items: BookWorkDto[], more: Partial<CatalogSearchResponse> = {}) => ({ items, total: items.length, limit: 48, offset: 0, ...more });
const search = () => vi.mocked(api.catalog.search);
const lastFilters = () => search().mock.calls.filter(([, , p]) => !p?.addedWithinDays).at(-1)![2];
const field = () => screen.getByRole('combobox', { name: 'Search the catalog' });

beforeEach(() => {
  vi.spyOn(api.catalog, 'search').mockResolvedValue(answer([book(1)]));
  vi.spyOn(discoveryApi, 'facets').mockResolvedValue({
    genres: ['Fiction', 'Poetry', 'History', 'Travel', 'Art', 'Science', 'Cooking'], languages: ['English', 'Hindi'], formats: ['Paperback'], years: { from: 1936, to: 2024 },
  });
  vi.spyOn(discoveryApi, 'suggest').mockResolvedValue([
    { kind: 'BOOK', bookId: 'b9', text: 'The Midnight Library', detail: 'Matt Haig' },
    { kind: 'AUTHOR', text: 'Midge Ure' },
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CatalogScreen', () => {
  it('suggests while typing, for keyboard and mouse', async () => {
    const onSelect = vi.fn();
    render(withProviders(<CatalogScreen onSelectBook={onSelect} />));
    fireEvent.change(field(), { target: { value: 'mid' } });
    expect((await screen.findAllByRole('option', { name: /Midnight|Midge/ })).length).toBe(2);
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(field().getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /Midnight/ }).id);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('b9');
    expect(screen.queryByRole('option', { name: /Midnight/ })).toBeNull();

    fireEvent.change(field(), { target: { value: 'midg' } });
    fireEvent.click(await screen.findByRole('option', { name: /Midge Ure/ }));
    await waitFor(() => expect(lastFilters()).toMatchObject({ author: 'Midge Ure', search: undefined }));
    fireEvent.change(field(), { target: { value: 'mid' } });
    await screen.findByRole('option', { name: /Midnight/ });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('option', { name: /Midnight/ })).toBeNull();
    expect((field() as HTMLInputElement).value).toBe('mid'); // only the list closes
  });

  it('filters by what the catalog has, and clears it all at once', async () => {
    render(withProviders(<CatalogScreen onSelectBook={() => undefined} />));
    fireEvent.change(await screen.findByLabelText('More genres'), { target: { value: 'Cooking' } });
    fireEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.change(await screen.findByLabelText('Language'), { target: { value: 'Hindi' } });
    fireEvent.change(screen.getByLabelText('Published from'), { target: { value: '19' } });
    await waitFor(() => expect(lastFilters()).toMatchObject({ category: 'Cooking', language: 'Hindi', yearFrom: undefined })); // half a year
    fireEvent.change(screen.getByLabelText('Published from'), { target: { value: '1990' } });
    await waitFor(() => expect(lastFilters()).toMatchObject({ yearFrom: 1990 }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(lastFilters()).toMatchObject({ category: undefined, language: undefined, yearFrom: undefined }));
  });

  it('offers the likely meaning of a typo', async () => {
    search().mockResolvedValue(answer([], { didYouMean: 'Dune' }));
    render(withProviders(<CatalogScreen onSelectBook={() => undefined} />));
    fireEvent.click(await screen.findByRole('button', { name: 'Dune' }));
    await waitFor(() => expect(lastFilters()).toMatchObject({ search: 'Dune' }));
  });

  it('shows more on request, and new arrivals unless everything is new', async () => {
    search().mockImplementation(async (_o, _l, p) => (p?.addedWithinDays ? answer([book(7)]) : answer([book(1)], { total: 100 })));
    render(withProviders(<CatalogScreen onSelectBook={() => undefined} />));
    expect(await screen.findByRole('region', { name: 'New arrivals' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(lastFilters()).toMatchObject({ limit: 96 }));
  });
});

describe('BranchCopies', () => {
  const branch = { libraryId: 'north', libraryName: 'North', member: false, editions: [{ editionId: 'e1', editionLabel: 'First', available: 2 }] };

  it('has a copy sent here, or collected where the reader is a member', async () => {
    vi.spyOn(discoveryApi, 'branches').mockResolvedValue([branch, { ...branch, libraryId: 'south', libraryName: 'South', member: true }]);
    const sendHere = vi.spyOn(discoveryApi, 'sendHere').mockResolvedValue({ hold: { status: 'WAITLISTED' } as ReservationDto, asked: true });
    const hold = vi.spyOn(api.circulation, 'createReservation').mockResolvedValue({} as ReservationDto);
    render(withProviders(<BranchCopies book={{ ...book(1), availableCopies: 0 }} />));
    expect(await screen.findByText('2 at North')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Collect it there: North/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Collect it there: South/ }));
    await waitFor(() => expect(hold).toHaveBeenCalledWith('org', 'south', { editionId: 'e1' }));
    fireEvent.click(screen.getByRole('button', { name: /sent here from North/ }));
    expect(sendHere).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Place the hold' }));
    await waitFor(() => expect(sendHere).toHaveBeenCalledWith('org', 'lib', 'b1', 'north', 'e1'));
    expect(await screen.findByText('Hold placed. North is asked to send its copy.')).toBeTruthy();
  });

  it('does not offer to send one while there is a copy here', async () => {
    vi.spyOn(discoveryApi, 'branches').mockResolvedValue([branch]);
    render(withProviders(<BranchCopies book={book(1)} />));
    expect(await screen.findByText('2 at North')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /sent here/ })).toBeNull();
  });
});
