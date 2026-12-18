import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/network';
import { isRetryable } from './queryClient';
import { api, withSignal } from '../api/client';

describe('query retry policy', () => {
  it('retries connection trouble and server errors, never client errors', () => {
    expect(isRetryable(new ApiError('x', 'network'))).toBe(true);
    expect(isRetryable(new ApiError('x', 'timeout'))).toBe(true);
    expect(isRetryable(new ApiError('x', 'http', 503))).toBe(true);
    expect(isRetryable(new ApiError('x', 'http', 404))).toBe(false);
    expect(isRetryable(new ApiError('x', 'http', 403))).toBe(false);
    expect(isRetryable(new ApiError('x', 'aborted'))).toBe(false);
    expect(isRetryable(new Error('x'))).toBe(false);
  });
});

describe('withSignal', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cancels the request of a query that is no longer needed', async () => {
    let seen: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        seen = init?.signal ?? undefined;
        return new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        );
      }),
    );
    const controller = new AbortController();
    const p = withSignal(controller.signal, () => api.libraries.getDirectory());
    controller.abort();
    await expect(p).rejects.toMatchObject({ kind: 'aborted' });
    expect(seen?.aborted).toBe(true);
  });

  it('does not leak the signal into the next call', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        signals.push(init?.signal);
        return Promise.resolve(new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }));
      }),
    );
    const controller = new AbortController();
    await withSignal(controller.signal, () => api.libraries.getDirectory());
    controller.abort();
    await api.libraries.getDirectory(); // a later, unrelated call must not be cancelled
    expect(signals[1]?.aborted).toBe(false);
  });
});
