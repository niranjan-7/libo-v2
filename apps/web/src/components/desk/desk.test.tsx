import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderTimelineDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { ReaderTimelineDialog } from './ReaderTimelineDialog';
import { TodayScreen } from './TodayScreen';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentRole: 'OWNER', currentOrg: { organization: { organizationId: 'org' } }, currentLibrary: { libraryId: 'lib', name: 'Main' } }),
}));
vi.mock('../opening-hours/OpeningHoursLine', () => ({ OpeningHoursLine: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TodayScreen', () => {
  it('links every count to the list it was counted from', async () => {
    const none = { count: 0, items: [] };
    vi.spyOn(api.desk, 'today').mockResolvedValue({
      dueToday: none,
      readyForPickup: none,
      newMembers: none,
      overdue: { count: 7, items: [{ id: 'l1', title: 'Dune', readerName: 'Asha', at: '2026-12-01T10:00:00Z' }] },
    });
    render(withProviders(<TodayScreen />));
    const overdue = await screen.findByRole('region', { name: 'Overdue' });
    expect(overdue.textContent).toContain('Asha · since');
    expect(screen.getByRole('link', { name: /See all 7/ }).getAttribute('href')).toBe('/l/lib/circulation?show=overdue');
    expect(screen.getByText('Nothing is due back today.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Asking to join/ }).getAttribute('href')).toBe('/l/lib/members');
  });
});

describe('ReaderTimelineDialog', () => {
  const page = (over: Partial<ReaderTimelineDto> = {}): ReaderTimelineDto => ({
    readerName: 'Asha',
    currencyCode: 'INR',
    hasMore: false,
    items: [
      { id: 'n1', kind: 'NOTE', at: '2026-12-02T10:00:00Z', text: 'Likes maps', detail: 'Lee', amount: null, canDelete: true },
      { id: 'n2', kind: 'NOTE', at: '2026-12-01T10:00:00Z', text: 'Not mine', detail: 'Sam', amount: null, canDelete: false },
    ],
    ...over,
  });

  it('adds a note, and asks before deleting one', async () => {
    const load = vi.spyOn(api.desk, 'timeline').mockResolvedValue(page());
    const add = vi.spyOn(api.desk, 'addNote').mockResolvedValue({ noteId: 'n3' });
    const remove = vi.spyOn(api.desk, 'deleteNote').mockResolvedValue();
    render(withProviders(<ReaderTimelineDialog readerId="r1" onClose={() => undefined} />));
    await screen.findByText('Likes maps');
    fireEvent.change(screen.getByLabelText('Add a note for staff'), { target: { value: ' Call first ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(add).toHaveBeenCalledWith('org', 'lib', 'r1', 'Call first'));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete for good?' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('org', 'lib', 'n1'));
  });

  it('loads older entries from where the list ends', async () => {
    const load = vi.spyOn(api.desk, 'timeline').mockResolvedValue(page({ hasMore: true }));
    render(withProviders(<ReaderTimelineDialog readerId="r1" onClose={() => undefined} />));
    fireEvent.click(await screen.findByRole('button', { name: 'Show older' }));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('org', 'lib', 'r1', 2));
  });
});
