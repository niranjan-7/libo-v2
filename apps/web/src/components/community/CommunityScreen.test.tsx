import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CollectionDto, OrgRole } from '@library/contracts';
import { ToastProvider } from '../ui/Toast';
import { CommunityScreen } from './CommunityScreen';
import { api } from '../../api/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../../test/queryTestUtils';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { organization: { organizationId: 'org-1' } },
    currentLibrary: { libraryId: 'lib-1' },
    currentRole: OrgRole.MEMBER,
    user: { userId: 'u-1' },
  }),
}));

const collection = {
  collectionId: 'col-9',
  title: 'Winter reads',
  description: 'Cosy books',
  visibility: 'PUBLIC',
  ownerUserId: 'u-2',
  ownerName: 'Bea',
  items: [],
  itemsCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as CollectionDto;

let search = '';
const LocationProbe = () => {
  search = useLocation().search;
  return null;
};

const renderAt = (url: string) =>
  render(
    <QueryClientProvider client={testQueryClient()}>
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <Routes>
          <Route
            path="/l/lib-1/community"
            element={
              <>
                <CommunityScreen />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </ToastProvider>
    </MemoryRouter>
    </QueryClientProvider>,
  );

describe('CommunityScreen shared links', () => {
  beforeEach(() => {
    vi.spyOn(api.community, 'getCollections').mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens the collection named in ?collectionId and then drops the parameter', async () => {
    const deepLink = vi
      .spyOn(api.community, 'getDeepLinkCollection')
      .mockResolvedValue({ collection, isOwner: false, accessLevel: 'PUBLIC' });
    renderAt('/l/lib-1/community?collectionId=col-9');

    expect(await screen.findByText('Winter reads')).toBeTruthy();
    expect(deepLink).toHaveBeenCalledWith('org-1', 'col-9');
    await waitFor(() => expect(search).toBe(''));
  });

  it('explains when the shared collection is unavailable', async () => {
    vi.spyOn(api.community, 'getDeepLinkCollection').mockRejectedValue(new Error('Forbidden'));
    renderAt('/l/lib-1/community?collectionId=col-9');
    expect(await screen.findByText(/shared collection isn't available/)).toBeTruthy();
    await waitFor(() => expect(search).toBe(''));
  });
});
