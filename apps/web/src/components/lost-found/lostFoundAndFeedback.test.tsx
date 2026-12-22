import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { FeedbackScreen } from '../feedback/FeedbackScreen';
import { LostFoundScreen } from './LostFoundScreen';

const model = vi.hoisted(() => ({ effectiveRole: 'READER' }));
vi.mock('../shell/useLibraryModel', () => ({ useLibraryModel: () => model }));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { organization: { organizationId: 'org' } }, currentLibrary: { libraryId: 'lib' } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  model.effectiveRole = 'READER';
});

describe('LostFoundScreen', () => {
  it('lets a reader claim an item with a description for staff', async () => {
    vi.spyOn(api.foundItems, 'list').mockResolvedValue([
      { itemId: 'i1', description: 'Black umbrella', foundWhere: 'Hall', foundOn: '2026-12-01', myClaim: null },
    ]);
    const claim = vi.spyOn(api.foundItems, 'claim').mockResolvedValue(undefined);
    render(withProviders(<LostFoundScreen />));
    fireEvent.click(await screen.findByRole('button', { name: 'This is mine: Black umbrella' }));
    fireEvent.change(screen.getByLabelText(/Something only the owner/), { target: { value: 'Wooden handle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send claim' }));
    await waitFor(() => expect(claim).toHaveBeenCalledWith('org', 'lib', 'i1', 'Wooden handle'));
  });

  it('lets staff hand an item to one of its claimants', async () => {
    model.effectiveRole = 'LIBRARIAN';
    const claimant = (userId: string, name: string) => ({ userId, name, message: 'Mine', status: 'OPEN' as const, at: '2026-12-02T00:00:00Z' });
    vi.spyOn(api.foundItems, 'all').mockResolvedValue([
      {
        itemId: 'i1', description: 'Umbrella', foundWhere: '', foundOn: '2026-12-01', privateNote: 'Wooden handle', status: 'FOUND', closedAt: null,
        claims: [claimant('u1', 'Ada Reader'), claimant('u2', 'Ben Reader')],
      },
    ]);
    const give = vi.spyOn(api.foundItems, 'markReturned').mockResolvedValue(undefined);
    render(withProviders(<LostFoundScreen />));
    expect(await screen.findByText('For staff: Wooden handle')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Not collected' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Returned to Ada' }));
    expect(screen.getByText(/Other claims are declined/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as returned' }));
    await waitFor(() => expect(give).toHaveBeenCalledWith('org', 'lib', 'i1', 'u1'));
  });
});

describe('FeedbackScreen', () => {
  it('sends without a name when asked to', async () => {
    vi.spyOn(api.feedback, 'mine').mockResolvedValue([]);
    const send = vi.spyOn(api.feedback, 'send').mockResolvedValue(undefined);
    render(withProviders(<FeedbackScreen />));
    fireEvent.change(screen.getByLabelText('Your message'), { target: { value: 'Too cold' } });
    fireEvent.click(screen.getByLabelText('Send without my name'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('org', 'lib', { body: 'Too cold', anonymous: true }));
  });

  it('offers staff no reply to an anonymous message', async () => {
    model.effectiveRole = 'ADMIN';
    vi.spyOn(api.feedback, 'list').mockResolvedValue([
      { feedbackId: 'f1', body: 'Too cold', done: false, reply: null, sentAt: '2026-12-01T00:00:00Z', senderName: null, canReply: false },
    ]);
    render(withProviders(<FeedbackScreen />));
    expect(await screen.findByText(/Sent without a name/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark as done' })).toBeTruthy();
  });
});
