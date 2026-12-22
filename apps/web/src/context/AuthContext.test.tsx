import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { api } from '../api/client';
import { ApiError, MESSAGES, RECONNECTED_EVENT } from '../api/network';

const Probe = () => {
  const { isLoading, isAuthenticated, connectionError } = useAuth();
  return <div data-testid="state">{isLoading ? 'loading' : `${isAuthenticated ? 'in' : 'out'}|${connectionError ?? ''}`}</div>;
};
const state = () => screen.getByTestId('state').textContent;

const me = { user: { userId: 'u-1', email: 'a@b.c', displayName: 'A' } } as never;

describe('AuthProvider startup session check', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps the session through an outage and finishes signing in when the server is back', async () => {
    localStorage.setItem('active_lib_id', 'lib-1');
    const getMe = vi
      .spyOn(api.auth, 'getMe')
      .mockRejectedValueOnce(new ApiError(MESSAGES.network, 'network'))
      .mockResolvedValue(me);
    vi.spyOn(api.organizations, 'getAll').mockResolvedValue([]);
    vi.spyOn(api.libraries, 'getMyLibraries').mockResolvedValue([]);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(state()).toBe(`out|${MESSAGES.network}`));
    // The remembered library selection survives the outage.
    expect(localStorage.getItem('active_lib_id')).toBe('lib-1');

    await act(async () => {
      window.dispatchEvent(new Event(RECONNECTED_EVENT));
    });
    await waitFor(() => expect(state()).toBe('in|'));
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it('is not signed in until the libraries have loaded, so the open page is not taken for one without access', async () => {
    const seen: string[] = [];
    const Watch = () => {
      const { isAuthenticated, isLoading, organizations } = useAuth();
      seen.push(`${isLoading}|${isAuthenticated}|${organizations.length}`);
      return null;
    };
    const org = { organization: { organizationId: 'o', name: 'O' }, libraries: [], role: 'MEMBER' };
    vi.spyOn(api.auth, 'getMe').mockRejectedValueOnce(new ApiError(MESSAGES.network, 'network')).mockResolvedValue(me);
    vi.spyOn(api.organizations, 'getAll').mockResolvedValue([org] as never);
    vi.spyOn(api.libraries, 'getMyLibraries').mockResolvedValue([]);
    render(
      <AuthProvider>
        <Watch />
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(state()).toBe(`out|${MESSAGES.network}`));
    await act(async () => {
      window.dispatchEvent(new Event(RECONNECTED_EVENT));
    });
    await waitFor(() => expect(state()).toBe('in|'));
    expect(seen.filter((s) => s.includes('|true|0'))).toEqual([]);
  });

  it('treats a 401 as signed out', async () => {
    vi.spyOn(api.auth, 'getMe').mockRejectedValue(new ApiError('Unauthorized', 'http', 401));
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(state()).toBe('out|'));
  });
});
