import { API_ORIGIN } from './env';

export interface TestUser {
  userId: string;
  email: string;
  token: string;
  name: string;
}

export interface World {
  runId: string;
  orgId: string;
  libraryId: string;
  owner: TestUser;
}

export interface CopyRow {
  copyId: string;
  bookId: string;
  barcode: string;
  bookTitle: string;
  status: string;
}

/** Password of every throwaway account the tests register. */
export const PASSWORD = 'Password123!';

/** Calls the API directly, for setting up what a test needs before it opens the browser. */
export async function call<T = any>(method: 'GET' | 'POST' | 'PUT', path: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_ORIGIN}/api/v1${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

export const emailFor = (runId: string, label: string) => `e2e-${runId}-${label}@library.test`;

export async function register(runId: string, label: string, name: string): Promise<TestUser> {
  const email = emailFor(runId, label);
  const res = await call('POST', '/auth/register', undefined, { email, password: PASSWORD, displayName: name });
  // Only the test about the welcome tour wants to be shown around.
  await call('PUT', '/account/preferences', res.token, { toursDone: ['staff', 'reader'] });
  return { userId: res.user.userId, email, token: res.token, name };
}

export const libraryPath = (world: World, path: string) =>
  `/organizations/${world.orgId}/libraries/${world.libraryId}${path}`;

/** Registers someone and has the owner approve them as a reader of the library. */
export async function addReader(world: World, name: string): Promise<TestUser> {
  const label = `${name.replace(/\W+/g, '-').toLowerCase()}-${Date.now().toString(36)}`;
  const reader = await register(world.runId, label, name);
  const request = await call('POST', `/libraries/${world.libraryId}/access-requests`, reader.token, { notes: 'e2e' });
  await call('POST', libraryPath(world, `/access-requests/${request.requestId}/approve`), world.owner.token, {});
  return reader;
}
