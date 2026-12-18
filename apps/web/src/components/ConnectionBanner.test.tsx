import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ConnectionBanner, RECONNECTED_EVENT } from './ConnectionBanner';
import { setConnectionStatus } from '../api/network';

describe('ConnectionBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => setConnectionStatus('online'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows nothing while connected', () => {
    const { container } = render(<ConnectionBanner />);
    expect(container.innerHTML).toBe('');
  });

  it('tells the user when the device is offline', () => {
    render(<ConnectionBanner />);
    act(() => setConnectionStatus('offline'));
    expect(screen.getByRole('status').textContent).toMatch(/You're offline/);
  });

  it('re-checks an unreachable server, then says it is back and announces the reconnect', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const reconnected = vi.fn();
    window.addEventListener(RECONNECTED_EVENT, reconnected);

    render(<ConnectionBanner />);
    act(() => setConnectionStatus('unreachable'));
    expect(screen.getByRole('status').textContent).toMatch(/Can't reach the server/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000); // first probe fails
    });
    expect(screen.getByRole('status').textContent).toMatch(/Can't reach the server/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000); // second probe succeeds
    });
    expect(screen.getByRole('status').textContent).toMatch(/Back online/);
    expect(reconnected).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByRole('status')).toBeNull();
    window.removeEventListener(RECONNECTED_EVENT, reconnected);
  });
});
