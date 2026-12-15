import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './client';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('api client session handling', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the CSRF header and the session cookie, never an Authorization header', async () => {
    localStorage.setItem('auth_token', 'stale-token-from-an-old-build');
    fetchMock.mockResolvedValue(jsonResponse({ user: { userId: 'u1' }, organizations: [] }));

    await api.auth.getMe();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/auth/me');
    expect(init.credentials).toBe('include');
    expect(init.headers['X-Requested-With']).toBe('libo-web');
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('does not store the login token in localStorage', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ user: { userId: 'u1' }, token: 'secret-jwt', organizations: [] }));

    await api.auth.login({ email: 'a@b.test', password: 'Password123!' });

    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(Object.values({ ...localStorage })).not.toContain('secret-jwt');
  });

  it("surfaces the API's error message", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: 'Invalid email or password' }, 401));

    await expect(api.auth.login({ email: 'a@b.test', password: 'nope' })).rejects.toThrow(
      'Invalid email or password',
    );
  });
});
