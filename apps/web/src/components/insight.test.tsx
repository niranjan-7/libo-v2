import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DeskOptionsDto, TrendsDto, UserPreferences } from '@library/contracts';
import { deskOptionsApi, preferencesApi, trendsApi } from '../api/insight';
import { keyName, keysInUse, typesText } from '../lib/shortcuts';
import { offerReceipt } from '../lib/receipts';
import { withProviders } from '../test/queryTestUtils';
import { niceTop, Trends } from './admin/Trends';
import { ShortcutsCard } from './preferences/PreferenceCards';
import { Tip } from './preferences/Tip';
import { usePreferences } from './preferences/usePreferences';
import { useShortcuts } from './preferences/useShortcuts';
import { ReceiptHost } from './receipts/ReceiptHost';
import { WelcomeTour } from './tour/WelcomeTour';

vi.mock('./circulation/desk/queries', () => ({
  useDeskIds: () => ({ orgId: 'org', libraryId: 'lib' }),
  useCirculationPolicy: () => ({ data: { currencyCode: 'INR' } }),
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ currentLibrary: { name: 'City Library' } }) }));
vi.mock('./branding/useBranding', () => ({ useBranding: () => undefined }));

const OPTIONS: DeskOptionsDto = { receipts: 'NEVER', paper: 'THERMAL_80', showLogo: true, footer: 'See you soon', tour: true };
let saved: UserPreferences;
const show = (ui: React.ReactElement) => render(withProviders(ui));

beforeEach(() => {
  saved = {};
  vi.spyOn(preferencesApi, 'get').mockImplementation(async () => saved);
  vi.spyOn(preferencesApi, 'save').mockImplementation(async (change) => (saved = { ...saved, ...change }));
  vi.spyOn(deskOptionsApi, 'get').mockResolvedValue(OPTIONS);
  window.print = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const press = (key: string, more: Partial<KeyboardEvent> = {}) => keyName({ key, code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...more });

describe('shortcuts', () => {
  it('names keys the same on every keyboard, and tells typing from commands', () => {
    expect(press('F2')).toBe('F2');
    expect(press('?', { shiftKey: true })).toBe('?');
    expect(press('ç', { code: 'KeyC', altKey: true })).toBe('Alt+C');
    expect(press('F3', { shiftKey: true })).toBe('Shift+F3');
    expect(press('Enter')).toBeNull();
    expect([typesText('/'), typesText('F2'), typesText('Alt+C')]).toEqual([true, false, false]);
    expect(keysInUse({ return: null, search: 'F4' })).toEqual({ checkout: 'F2', return: null, search: 'F4', help: '?' });
  });

  it('runs an action, but leaves single keys alone while someone types', async () => {
    saved = { shortcuts: { return: null } };
    const checkout = vi.fn();
    const giveBack = vi.fn();
    const search = vi.fn();
    const Page = () => {
      useShortcuts({ checkout, return: giveBack, search });
      return usePreferences().preferences ? <input aria-label="Name" /> : null;
    };
    show(<Page />);
    const field = await screen.findByLabelText('Name');
    fireEvent.keyDown(field, { key: '/' });
    expect(search).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: '/' });
    fireEvent.keyDown(field, { key: 'F2' });
    fireEvent.keyDown(document.body, { key: 'F3' });
    expect([search, checkout, giveBack].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('changes a key, refuses one that is taken, and turns one off', async () => {
    show(<ShortcutsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the key for: Check out a book' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Press the new key' }), { key: 'F3' });
    expect(screen.getByRole('alert').textContent).toMatch(/F3 is already used for "Return a book"/);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Press the new key' }), { key: 'F8' });
    await waitFor(() => expect(saved.shortcuts).toEqual({ checkout: 'F8' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn off: Search' }));
    await waitFor(() => expect(saved.shortcuts).toEqual({ checkout: 'F8', search: null }));
  });
});

describe('receipts', () => {
  const lend = (text: string, group = 'out-1') => act(async () => offerReceipt({ title: 'Borrowed', group, line: { text } }));

  it('prints nothing unless the library wants receipts', async () => {
    show(<ReceiptHost />);
    await lend('Dune');
    await waitFor(() => expect(deskOptionsApi.get).toHaveBeenCalled());
    expect(window.print).not.toHaveBeenCalled();
    expect(screen.queryByTestId('receipt')).toBeNull();
  });

  it('asks, and puts books lent to one reader on one receipt', async () => {
    vi.mocked(deskOptionsApi.get).mockResolvedValue({ ...OPTIONS, receipts: 'ASK' });
    show(<ReceiptHost />);
    await lend('Dune');
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    await lend('Emma');
    fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
    expect(window.print).toHaveBeenCalledTimes(1);
    const receipt = screen.getByTestId('receipt').textContent;
    for (const part of ['City Library', 'Dune', 'Emma', 'See you soon']) expect(receipt).toContain(part);
    // Printed: the next book starts a new one, and so would another reader's.
    await lend('Ulysses');
    await waitFor(() => expect(screen.getByTestId('receipt').textContent).toContain('Ulysses'));
    expect(screen.getByTestId('receipt').textContent).not.toContain('Dune');
  });

  it('prints by itself when the library chose that', async () => {
    vi.mocked(deskOptionsApi.get).mockResolvedValue({ ...OPTIONS, receipts: 'AUTO' });
    show(<ReceiptHost />);
    await lend('Dune');
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the welcome tour and tips', () => {
  it('shows a new person around once', async () => {
    show(<WelcomeTour name="reader" />);
    const tour = within(await screen.findByRole('dialog', { name: /Welcome/ }));
    expect(tour.getByText('Find a book')).toBeTruthy();
    fireEvent.click(tour.getByRole('button', { name: 'Next' }));
    expect(tour.getByText('2 of 5')).toBeTruthy();
    fireEvent.click(tour.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(saved.toursDone).toEqual(['reader']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays away when the library turned it off', async () => {
    vi.mocked(deskOptionsApi.get).mockResolvedValue({ ...OPTIONS, tour: false });
    show(<WelcomeTour name="staff" />);
    await waitFor(() => expect(deskOptionsApi.get).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hides tips for good', async () => {
    show(<Tip>Try this.</Tip>);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide tips' }));
    await waitFor(() => expect(screen.queryByText('Try this.')).toBeNull());
    expect(saved.hideTips).toBe(true);
  });
});

describe('trends', () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, loans: i === 11 ? 7 : 0, holdDays: i === 11 ? 2.5 : null }));
  const trends: TrendsDto = {
    countedAt: '2026-12-23T10:00:00Z',
    months,
    busiest: [{ weekday: 6, hour: 11, count: 5 }],
    genres: [{ name: 'Fantasy', loans: 4 }],
    fines: { charged: 100, collected: 40, waived: 20 },
    holds: { ready: 3, medianDays: 2.5 },
  };

  it('shows the year, with the numbers behind each chart', async () => {
    vi.spyOn(trendsApi, 'get').mockResolvedValue(trends);
    show(<Trends />);
    expect(await screen.findByText('50%')).toBeTruthy(); // 40 of the 80 that wasn't waived
    const loans = within(screen.getByRole('region', { name: 'Loans per month' }));
    expect(loans.getByRole('row', { name: 'December 2026 7', hidden: true })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Busiest hours' }).textContent).toContain('Busiest: Saturday around 11 am');
    expect(screen.getAllByText('2.5 days').length).toBeGreaterThan(0);
  });

  it('says so when there is nothing to count', async () => {
    vi.spyOn(trendsApi, 'get').mockResolvedValue({ ...trends, busiest: [], genres: [], fines: { charged: 0, collected: 0, waived: 0 }, holds: { ready: 0, medianDays: null } });
    show(<Trends />);
    expect(await screen.findByText('No fines yet')).toBeTruthy();
    expect(screen.getByText('No holds yet')).toBeTruthy();
  });

  it('gives an axis a round top', () => {
    expect([0, 3, 7, 12, 42, 180].map(niceTop)).toEqual([4, 4, 10, 20, 50, 200]);
  });
});
