import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  MESSAGES,
  getConnectionStatus,
  resilientFetch,
  setConnectionStatus,
} from './network';

const ok = () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });

/** A fetch that never answers until its signal aborts (a hung server). */
const hangingFetch = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

describe('resilientFetch', () => {
  beforeEach(() => setConnectionStatus('online'));
  afterEach(() => vi.unstubAllGlobals());

  it('retries a GET once after a network failure, then succeeds', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);
    const res = await resilientFetch('/api/v1/x', {}, { retryDelayMs: 0 });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getConnectionStatus()).toBe('online');
  });

  it('never retries a write, and explains a network failure plainly', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    const err = await resilientFetch('/api/v1/x', { method: 'POST' }, { retryDelayMs: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.kind).toBe('network');
    expect(err.message).toBe(MESSAGES.network);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getConnectionStatus()).toBe('unreachable');
  });

  it('retries a GET once on a gateway error and returns the second answer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetchMock);
    const res = await resilientFetch('/api/v1/x', {}, { retryDelayMs: 0 });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after the timeout with a "taking too long" error, without retrying', async () => {
    const fetchMock = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fetchMock);
    const err = await resilientFetch('/api/v1/x', {}, { timeoutMs: 20, retryDelayMs: 0 }).catch((e) => e);
    expect(err.kind).toBe('timeout');
    expect(err.message).toBe(MESSAGES.timeout);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A slow server is still reachable.
    expect(getConnectionStatus()).toBe('online');
  });

  it("reports a caller's cancel as aborted, not as a network problem", async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    const controller = new AbortController();
    const p = resilientFetch('/api/v1/x', { signal: controller.signal }, { retryDelayMs: 0 });
    controller.abort();
    const err = await p.catch((e) => e);
    expect(err.kind).toBe('aborted');
    expect(getConnectionStatus()).toBe('online');
  });
});
