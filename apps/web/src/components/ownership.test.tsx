import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrganizationMemberDto, OwnershipOfferDto, SecurityDto } from '@library/contracts';
import { api } from '../api/client';
import { ownershipApi } from '../api/ownership';
import { withProviders } from '../test/queryTestUtils';
import { OwnershipOffers } from './account/OwnershipOffers';
import { OwnershipCard } from './admin/OwnershipCard';

const auth = vi.hoisted(() => ({ user: { userId: 'me' }, refreshData: vi.fn(async () => undefined) }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));

const offer: OwnershipOfferDto = {
  organizationId: 'org',
  organizationName: 'City Library',
  fromUserId: 'me',
  fromName: 'Asha',
  toUserId: 'ben',
  toName: 'Ben',
  expiresAt: '2027-01-02T10:00:00Z',
};
const member = (userId: string, over: Partial<OrganizationMemberDto> = {}): OrganizationMemberDto => ({
  userId,
  email: `${userId}@x.test`,
  displayName: userId,
  role: 'READER',
  status: 'ACTIVE',
  joinedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('handing over an organization', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    auth.refreshData.mockClear();
  });

  it('lets the owner choose an active member and confirm with password and code', async () => {
    vi.spyOn(ownershipApi, 'offers').mockResolvedValue([]);
    vi.spyOn(api.auth, 'security').mockResolvedValue({ twoFactorEnabled: true } as SecurityDto);
    vi.spyOn(api.organizations, 'getMembers').mockResolvedValue([
      member('me'),
      member('ben'),
      member('gone', { status: 'SUSPENDED' }),
      member('child', { email: '' }),
    ]);
    const send = vi.spyOn(ownershipApi, 'offer').mockResolvedValue(offer);
    render(withProviders(<OwnershipCard orgId="org" orgName="City Library" />));
    fireEvent.click(await screen.findByRole('button', { name: 'Hand over ownership' }));
    await screen.findByRole('option', { name: 'ben (ben@x.test)' });
    expect(screen.getAllByRole('option')).toHaveLength(2);

    fireEvent.change(await screen.findByLabelText('Code from your authenticator app'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'secret' } });
    click('Send the offer');
    expect((await screen.findByRole('alert')).textContent).toContain('Choose who takes over');
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('New owner'), { target: { value: 'ben' } });
    click('Send the offer');
    await waitFor(() => expect(send).toHaveBeenCalledWith('org', 'ben', 'secret', '123456'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the owner who was asked, and takes the offer back', async () => {
    vi.spyOn(ownershipApi, 'offers').mockResolvedValue([offer]);
    const withdraw = vi.spyOn(ownershipApi, 'withdraw').mockResolvedValue();
    render(withProviders(<OwnershipCard orgId="org" orgName="City Library" />));
    expect(await screen.findByText('Ben')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Hand over ownership' })).toBeNull();
    click('Take the offer back');
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith('org'));
  });

  it('asks the other person, and loads their new role once they accept', async () => {
    vi.spyOn(ownershipApi, 'offers').mockResolvedValue([
      { ...offer, fromUserId: 'asha', toUserId: 'me' },
      { ...offer, organizationId: 'mine', organizationName: 'My Own' }, // one I made
    ]);
    const accept = vi.spyOn(ownershipApi, 'accept').mockResolvedValue();
    render(withProviders(<OwnershipOffers />));
    expect(await screen.findByText(/Take over City Library/)).toBeTruthy();
    expect(screen.queryByText(/My Own/)).toBeNull();
    click('Accept');
    expect(accept).not.toHaveBeenCalled();
    click('Become the owner');
    await waitFor(() => expect(accept).toHaveBeenCalledWith('org'));
    await waitFor(() => expect(auth.refreshData).toHaveBeenCalled());
  });
});
