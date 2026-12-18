import { describe, expect, it } from 'vitest';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../test/queryTestUtils';
import { useQueryState } from './useQueryState';

const wrapper =
  (client = testQueryClient()) =>
  ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

describe('useQueryState', () => {
  it('shows the fallback until loaded, then the data; null counts as data', async () => {
    const { result } = renderHook(
      () => useQueryState<string | null | undefined>({ queryKey: ['x'], queryFn: async () => null, fallback: undefined }),
      { wrapper: wrapper() },
    );
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toBeNull());
  });

  it('edits the cache in place, so another screen reading the same key sees the change', async () => {
    const client = testQueryClient();
    const { result } = renderHook(
      () => useQueryState<string[]>({ queryKey: ['reviews', 'b1'], queryFn: async () => ['a'], fallback: [] }),
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(result.current.data).toEqual(['a']));
    act(() => result.current.setData((prev) => ['new', ...prev]));
    expect(client.getQueryData(['reviews', 'b1'])).toEqual(['new', 'a']);
    // Screens are told on the query library's next tick.
    await waitFor(() => expect(result.current.data).toEqual(['new', 'a']));
  });
});
