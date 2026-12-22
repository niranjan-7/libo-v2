import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { NoticeBanner } from './NoticeBanner';
import { NoticesScreen } from './NoticesScreen';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib' },
  currentRole: 'MEMBER',
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const notice = (over: Partial<NoticeDto> = {}): NoticeDto => ({
  noticeId: 'n1',
  kind: 'CLOSURE',
  title: 'Closed on Friday',
  body: '',
  startsOn: '2026-01-01',
  endsOn: '2099-01-01',
  wholeOrganization: false,
  notify: false,
  notifiedAt: null,
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  auth.currentRole = 'MEMBER';
});

describe('NoticeBanner', () => {
  it('stays hidden once hidden, until the notice is edited', async () => {
    const load = vi.spyOn(api.notices, 'current').mockResolvedValue([notice()]);
    const first = render(withProviders(<NoticeBanner />));
    fireEvent.click(await screen.findByRole('button', { name: 'Hide notice: Closed on Friday' }));
    expect(screen.queryByText('Closed on Friday')).toBeNull();
    first.unmount();
    const second = render(withProviders(<NoticeBanner />));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Closed on Friday')).toBeNull();
    second.unmount();
    load.mockResolvedValue([notice({ updatedAt: '2026-01-02T00:00:00Z' })]);
    render(withProviders(<NoticeBanner />));
    expect(await screen.findByText('Closed on Friday')).toBeTruthy();
  });
});

describe('NoticesScreen', () => {
  it('leaves organization-wide notices to owners and admins', async () => {
    vi.spyOn(api.notices, 'all').mockResolvedValue([notice({ wholeOrganization: true })]);
    const first = render(withProviders(<NoticesScreen />));
    await screen.findByText('Closed on Friday');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New notice' }));
    expect(screen.queryByLabelText('Show in every branch')).toBeNull();
    first.unmount();
    auth.currentRole = 'ADMIN';
    render(withProviders(<NoticesScreen />));
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('sends only what can be saved, and keeps the form open when refused', async () => {
    vi.spyOn(api.notices, 'all').mockResolvedValue([notice()]);
    const update = vi.spyOn(api.notices, 'update').mockRejectedValue(new Error('That notice is gone.'));
    render(withProviders(<NoticesScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(document.getElementById('notice-title')!, { target: { value: 'Closed on Monday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That notice is gone.');
    expect(Object.keys(update.mock.calls[0][3]).sort()).toEqual(['body', 'endsOn', 'kind', 'notify', 'startsOn', 'title', 'wholeOrganization']);
  });
});
